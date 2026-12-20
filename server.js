
const express = require("express");
const http = require("http");
const path = require("path");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

const PORT = process.env.PORT || 3000;
const MONGODB_URI =
  process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/chatapp";
const JWT_SECRET = process.env.JWT_SECRET || "dev_secret_change_me";

const BREVO_API_KEY = process.env.BREVO_API_KEY;
const BREVO_SENDER_EMAIL = process.env.BREVO_SENDER_EMAIL;
const BREVO_SENDER_NAME = process.env.BREVO_SENDER_NAME || "ChatApp";

const OTP_EXPIRY_MS = 10 * 60 * 1000;
const OTP_RESEND_MS = 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;

/* USER MODEL */

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true
    },
    bio: {
      type: String,
      default: "Hey there! I am using ChatApp.",
      trim: true,
      maxlength: 200
    },
    password: {
      type: String,
      required: true
    },
    online: {
      type: Boolean,
      default: false
    },
    lastSeen: {
      type: Date,
      default: Date.now
    }
  },
  { timestamps: true }
);

const User = mongoose.model("User", userSchema);

/* EMAIL OTP MODEL */

const pendingRegistrationSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true
  },
  email: {
    type: String,
    required: true,
    unique: true,
    lowercase: true
  },
  password: {
    type: String,
    required: true
  },
  otpHash: {
    type: String,
    required: true
  },
  expiresAt: {
    type: Date,
    required: true,
    index: { expires: 0 }
  },
  lastSentAt: {
    type: Date,
    required: true
  },
  attempts: {
    type: Number,
    default: 0
  }
});

const PendingRegistration = mongoose.model(
  "PendingRegistration",
  pendingRegistrationSchema
);

/* MESSAGE MODEL */

const messageSchema = new mongoose.Schema(
  {
    sender: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true
    },
    receiver: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true
    },
    text: {
      type: String,
      required: true,
      trim: true,
      maxlength: 4000
    },
    read: {
      type: Boolean,
      default: false
    }
  },
  { timestamps: true }
);

const Message = mongoose.model("Message", messageSchema);

/* CONTACT REQUEST MODEL */

const contactRequestSchema = new mongoose.Schema(
  {
    sender: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true
    },
    receiver: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true
    },
    status: {
      type: String,
      enum: ["pending", "accepted", "rejected"],
      default: "pending"
    }
  },
  { timestamps: true }
);

contactRequestSchema.index(
  { sender: 1, receiver: 1 },
  { unique: true }
);

const ContactRequest = mongoose.model(
  "ContactRequest",
  contactRequestSchema
);

/* COMMON HELPERS */

function sign(user) {
  return jwt.sign(
    { id: user._id.toString() },
    JWT_SECRET,
    { expiresIn: "7d" }
  );
}

function publicUser(user) {
  return {
    id: user._id,
    name: user.name,
    email: user.email,
    bio: user.bio
  };
}

function auth(req, res, next) {
  try {
    const token = (req.headers.authorization || "").replace(
      "Bearer ",
      ""
    );

    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({
      error: "Please login again."
    });
  }
}

function hashOTP(otp) {
  return crypto
    .createHash("sha256")
    .update(otp)
    .digest("hex");
}

function safeCompare(a, b) {
  const first = Buffer.from(a, "hex");
  const second = Buffer.from(b, "hex");

  return (
    first.length === second.length &&
    crypto.timingSafeEqual(first, second)
  );
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, (character) => {
    const entities = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    };

    return entities[character];
  });
}

/* SEND OTP USING BREVO API */

async function sendOTPEmail(email, name, otp) {
  if (!BREVO_API_KEY || !BREVO_SENDER_EMAIL) {
    throw new Error("Email service is not configured.");
  }

  const safeName = escapeHTML(name);

  const response = await fetch(
    "https://api.brevo.com/v3/smtp/email",
    {
      method: "POST",
      headers: {
        "api-key": BREVO_API_KEY,
        "accept": "application/json",
        "content-type": "application/json"
      },
      body: JSON.stringify({
        sender: {
          name: BREVO_SENDER_NAME,
          email: BREVO_SENDER_EMAIL
        },
        to: [
          {
            email: email,
            name: name
          }
        ],
        subject: "Your ChatApp verification code",
        htmlContent: `
          <div style="font-family:Arial,sans-serif;padding:20px">
            <h2>Welcome to ChatApp!</h2>
            <p>Hello ${safeName},</p>
            <p>Your email verification code is:</p>
            <h1 style="letter-spacing:8px">${otp}</h1>
            <p>This code expires in 10 minutes.</p>
            <p>Please do not share this code with anyone.</p>
            <p>Team ChatApp</p>
          </div>
        `
      })
    }
  );

  if (!response.ok) {
    const errorText = await response.text();
    console.error("Brevo email error:", response.status, errorText);
    throw new Error("Could not send verification email.");
  }
}

/* REGISTER: SEND OTP, DO NOT CREATE ACCOUNT YET */

app.post("/api/register", async (req, res) => {
  try {
    const name = (req.body.name || "").trim();
    const email = (req.body.email || "").trim().toLowerCase();
    const password = req.body.password || "";

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!name || name.length > 60 || !emailRegex.test(email) ||
        typeof password !== "string" || password.length < 6) {
      return res.status(400).json({
        error: "Enter a valid name, email and password of at least 6 characters."
      });
    }

    const exists = await User.findOne({ email });

    if (exists) {
      return res.status(409).json({
        error: "Email already registered."
      });
    }

    const pending = await PendingRegistration.findOne({ email });
    const now = Date.now();

    if (
      pending &&
      now - pending.lastSentAt.getTime() < OTP_RESEND_MS
    ) {
      return res.status(429).json({
        error: "Please wait 60 seconds before requesting another OTP."
      });
    }

    const otp = crypto.randomInt(100000, 1000000).toString();
    const passwordHash = await bcrypt.hash(password, 10);

    await sendOTPEmail(email, name, otp);

    await PendingRegistration.findOneAndUpdate(
      { email },
      {
        name,
        email,
        password: passwordHash,
        otpHash: hashOTP(otp),
        expiresAt: new Date(now + OTP_EXPIRY_MS),
        lastSentAt: new Date(now),
        attempts: 0
      },
      {
        upsert: true,
        new: true,
        setDefaultsOnInsert: true
      }
    );

    res.json({
      message: "Verification code sent to your email."
    });
  } catch (error) {
    console.error("Registration error:", error.message);

    res.status(500).json({
      error: "Registration failed. Please try again."
    });
  }
});

/* VERIFY OTP AND CREATE ACCOUNT */

app.post("/api/verify-otp", async (req, res) => {
  try {
    const email = (req.body.email || "").trim().toLowerCase();
    const otp = String(req.body.otp || "").trim();

    if (!email || !/^\d{6}$/.test(otp)) {
      return res.status(400).json({
        error: "Enter your email and 6-digit verification code."
      });
    }

    const pending = await PendingRegistration.findOne({ email });

    if (!pending) {
      return res.status(404).json({
        error: "No pending verification found. Please sign up again."
      });
    }

    if (pending.expiresAt.getTime() < Date.now()) {
      await PendingRegistration.deleteOne({ _id: pending._id });

      return res.status(400).json({
        error: "OTP expired. Please sign up again."
      });
    }

    if (pending.attempts >= OTP_MAX_ATTEMPTS) {
      await PendingRegistration.deleteOne({ _id: pending._id });

      return res.status(429).json({
        error: "Too many incorrect attempts. Please sign up again."
      });
    }

    if (!safeCompare(hashOTP(otp), pending.otpHash)) {
      pending.attempts += 1;
      await pending.save();

      return res.status(400).json({
        error: "Incorrect verification code."
      });
    }

    const existingUser = await User.findOne({ email });

    if (existingUser) {
      await PendingRegistration.deleteOne({ _id: pending._id });

      return res.status(409).json({
        error: "Email already registered. Please login."
      });
    }

    const user = await User.create({
      name: pending.name,
      email: pending.email,
      password: pending.password
    });

    await PendingRegistration.deleteOne({ _id: pending._id });

    res.json({
      message: "Email verified. Account created successfully.",
      token: sign(user),
      user: publicUser(user)
    });
  } catch (error) {
    console.error("OTP verification error:", error.message);

    if (error.code === 11000) {
      return res.status(409).json({
        error: "Email already registered. Please login."
      });
    }

    res.status(500).json({
      error: "OTP verification failed."
    });
  }
});

/* RESEND OTP */

app.post("/api/resend-otp", async (req, res) => {
  try {
    const email = (req.body.email || "").trim().toLowerCase();

    if (!email) {
      return res.status(400).json({
        error: "Email is required."
      });
    }

    const pending = await PendingRegistration.findOne({ email });

    if (!pending) {
      return res.status(404).json({
        error: "No pending registration found. Please sign up again."
      });
    }

    const now = Date.now();

    if (now - pending.lastSentAt.getTime() < OTP_RESEND_MS) {
      return res.status(429).json({
        error: "Please wait 60 seconds before requesting another OTP."
      });
    }

    const otp = crypto.randomInt(100000, 1000000).toString();

    await sendOTPEmail(email, pending.name, otp);

    pending.otpHash = hashOTP(otp);
    pending.expiresAt = new Date(now + OTP_EXPIRY_MS);
    pending.lastSentAt = new Date(now);
    pending.attempts = 0;

    await pending.save();

    res.json({
      message: "A new verification code has been sent."
    });
  } catch (error) {
    console.error("Resend OTP error:", error.message);

    res.status(500).json({
      error: "Could not resend OTP. Please try again."
    });
  }
});

/* LOGIN */

app.post("/api/login", async (req, res) => {
  try {
    const email = (req.body.email || "").trim().toLowerCase();

    const user = await User.findOne({ email });

    if (
      !user ||
      !(await bcrypt.compare(
        req.body.password || "",
        user.password
      ))
    ) {
      return res.status(401).json({
        error: "Invalid email or password."
      });
    }

    res.json({
      token: sign(user),
      user: publicUser(user)
    });
  } catch (error) {
    res.status(500).json({
      error: "Login failed."
    });
  }
});

/* UPDATE PROFILE */

app.put("/api/profile", auth, async (req, res) => {
  try {
    const { name, bio } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({
        error: "Name is required."
      });
    }

    if ((bio || "").length > 200) {
      return res.status(400).json({
        error: "Bio must be 200 characters or less."
      });
    }

    const user = await User.findByIdAndUpdate(
      req.user.id,
      {
        name: name.trim(),
        bio: (bio || "").trim()
      },
      {
        new: true,
        runValidators: true
      }
    );

    if (!user) {
      return res.status(404).json({
        error: "User not found."
      });
    }

    res.json({
      user: publicUser(user)
    });
  } catch (error) {
    res.status(500).json({
      error: "Profile update failed."
    });
  }
});

/* CHANGE EMAIL */

app.put("/api/profile/email", auth, async (req, res) => {
  try {
    const email = (req.body.email || "").trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!emailRegex.test(email)) {
      return res.status(400).json({
        error: "Please enter a valid email."
      });
    }

    const exists = await User.findOne({
      email,
      _id: { $ne: req.user.id }
    });

    if (exists) {
      return res.status(409).json({
        error: "Email already registered."
      });
    }

    const user = await User.findByIdAndUpdate(
      req.user.id,
      { email },
      {
        new: true,
        runValidators: true
      }
    );

    if (!user) {
      return res.status(404).json({
        error: "User not found."
      });
    }

    res.json({
      user: publicUser(user)
    });
  } catch (error) {
    res.status(500).json({
      error: "Email update failed."
    });
  }
});

/* CHANGE PASSWORD */

app.put("/api/profile/password", auth, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({
        error: "Please enter both passwords."
      });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({
        error: "New password must be at least 6 characters."
      });
    }

    const user = await User.findById(req.user.id);

    if (!user) {
      return res.status(404).json({
        error: "User not found."
      });
    }

    const isMatch = await bcrypt.compare(
      currentPassword,
      user.password
    );

    if (!isMatch) {
      return res.status(401).json({
        error: "Current password is incorrect."
      });
    }

    user.password = await bcrypt.hash(newPassword, 10);
    await user.save();

    res.json({
      message: "Password changed successfully."
    });
  } catch (error) {
    res.status(500).json({
      error: "Password change failed."
    });
  }
});

/* GET ACCEPTED CONTACTS */

app.get("/api/users", auth, async (req, res) => {
  try {
    const contacts = await ContactRequest.find({
      status: "accepted",
      $or: [
        { sender: req.user.id },
        { receiver: req.user.id }
      ]
    });

    const contactIds = contacts.map((contact) =>
      contact.sender.toString() === req.user.id
        ? contact.receiver
        : contact.sender
    );

    const users = await User.find({
      _id: { $in: contactIds }
    })
      .select("name online lastSeen")
      .sort({ name: 1 });

    res.json(users);
  } catch (error) {
    res.status(500).json({
      error: "Could not load private contacts."
    });
  }
});

/* SEARCH USERS */

app.get("/api/users/search", auth, async (req, res) => {
  try {
    const query = (req.query.q || "").trim();

    if (query.length < 2) {
      return res.json([]);
    }

    const safeQuery = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    const users = await User.find({
      _id: { $ne: req.user.id },
      $or: [
        { name: { $regex: safeQuery, $options: "i" } },
        { email: { $regex: safeQuery, $options: "i" } }
      ]
    })
      .select("name email")
      .limit(20);

    res.json(users);
  } catch (error) {
    res.status(500).json({
      error: "User search failed."
    });
  }
});

/* SEND CONTACT REQUEST */

app.post("/api/contacts/request/:userId", auth, async (req, res) => {
  try {
    const receiverId = req.params.userId;

    if (receiverId === req.user.id) {
      return res.status(400).json({
        error: "You cannot add yourself."
      });
    }

    const receiver = await User.findById(receiverId);

    if (!receiver) {
      return res.status(404).json({
        error: "User not found."
      });
    }

    const existing = await ContactRequest.findOne({
      $or: [
        { sender: req.user.id, receiver: receiverId },
        { sender: receiverId, receiver: req.user.id }
      ]
    });

    if (existing) {
      if (existing.status === "accepted") {
        return res.status(409).json({
          error: "You are already contacts."
        });
      }

      if (existing.status === "pending") {
        return res.status(409).json({
          error:
            existing.receiver.toString() === req.user.id
              ? "This user has already sent you a request."
              : "Request already sent."
        });
      }

      await ContactRequest.deleteOne({
        _id: existing._id
      });
    }

    await ContactRequest.create({
      sender: req.user.id,
      receiver: receiverId
    });

    res.json({
      message: "Contact request sent successfully."
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        error: "Request already exists."
      });
    }

    res.status(500).json({
      error: "Could not send contact request."
    });
  }
});

/* INCOMING CONTACT REQUESTS */

app.get("/api/contacts/requests", auth, async (req, res) => {
  try {
    const requests = await ContactRequest.find({
      receiver: req.user.id,
      status: "pending"
    })
      .populate("sender", "name email")
      .sort({ createdAt: -1 });

    res.json(requests);
  } catch (error) {
    res.status(500).json({
      error: "Could not load contact requests."
    });
  }
});

/* ACCEPT OR REJECT CONTACT REQUEST */

app.put("/api/contacts/request/:requestId", auth, async (req, res) => {
  try {
    const { action } = req.body;

    if (!["accept", "reject"].includes(action)) {
      return res.status(400).json({
        error: "Invalid action."
      });
    }

    const request = await ContactRequest.findOne({
      _id: req.params.requestId,
      receiver: req.user.id,
      status: "pending"
    });

    if (!request) {
      return res.status(404).json({
        error: "Pending contact request not found."
      });
    }

    if (action === "accept") {
      request.status = "accepted";
      await request.save();

      return res.json({
        message: "Contact request accepted."
      });
    }

    await ContactRequest.deleteOne({
      _id: request._id
    });

    res.json({
      message: "Contact request rejected."
    });
  } catch (error) {
    res.status(500).json({
      error: "Could not update contact request."
    });
  }
});

/* MESSAGES */

app.get("/api/messages/:userId", auth, async (req, res) => {
  try {
    const messages = await Message.find({
      $or: [
        {
          sender: req.user.id,
          receiver: req.params.userId
        },
        {
          sender: req.params.userId,
          receiver: req.user.id
        }
      ]
    })
      .sort({ createdAt: 1 })
      .limit(500);

    res.json(messages);
  } catch (error) {
    res.status(500).json({
      error: "Could not load messages."
    });
  }
});

/* ONLINE STATUS */

async function setOnline(id, value) {
  await User.findByIdAndUpdate(id, {
    online: value,
    lastSeen: new Date()
  });

  io.emit("presence", {
    userId: id,
    online: value,
    lastSeen: new Date()
  });
}

/* SOCKET AUTH */

io.use((socket, next) => {
  try {
    socket.user = jwt.verify(
      socket.handshake.auth.token,
      JWT_SECRET
    );

    next();
  } catch {
    next(new Error("Unauthorized"));
  }
});

/* SOCKET CONNECTION */

io.on("connection", async (socket) => {
  await setOnline(socket.user.id, true);

  /* SEND MESSAGE */

  socket.on("send_message", async ({ receiverId, text }) => {
    try {
      if (!receiverId || !text || !text.trim()) {
        return;
      }

      const msg = await Message.create({
        sender: socket.user.id,
        receiver: receiverId,
        text: text.trim()
      });

      const payload = {
        id: msg._id,
        sender: msg.sender,
        receiver: msg.receiver,
        text: msg.text,
        read: msg.read,
        createdAt: msg.createdAt
      };

      io.to(socket.id).emit("message", payload);

      for (const [id, s] of io.sockets.sockets) {
        if (s.user && s.user.id === receiverId) {
          s.emit("message", payload);
        }
      }
    } catch (error) {
      console.error("Message error:", error.message);
    }
  });

  /* TYPING */

  socket.on("typing", ({ receiverId, typing }) => {
    for (const [id, s] of io.sockets.sockets) {
      if (s.user && s.user.id === receiverId) {
        s.emit("typing", {
          userId: socket.user.id,
          typing
        });
      }
    }
  });

  /* DISCONNECT */

  socket.on("disconnect", () => {
    setOnline(socket.user.id, false).catch((error) => {
      console.error("Presence update error:", error.message);
    });
  });
});

/* START SERVER */

mongoose
  .connect(MONGODB_URI)
  .then(() => {
    server.listen(PORT, () => {
      console.log(`ChatApp running on port ${PORT}`);
    });
  })
  .catch((error) => {
    console.error(
      "MongoDB connection failed:",
      error.message
    );

    process.exit(1);
  });
