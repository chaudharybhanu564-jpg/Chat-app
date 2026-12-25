
const express = require("express");
const http = require("http");
const path = require("path");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const { Server } = require("socket.io");
const { createClient } = require("@supabase/supabase-js");
const multer = require("multer");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

const PORT = process.env.PORT || 3000;
const MONGODB_URI = process.env.MONGODB_URI;
const JWT_SECRET = process.env.JWT_SECRET;
const BREVO_API_KEY = process.env.BREVO_API_KEY;
const BREVO_SENDER_EMAIL = process.env.BREVO_SENDER_EMAIL;
const BREVO_SENDER_NAME = process.env.BREVO_SENDER_NAME || "ChatApp";
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY;

const supabase = createClient(
  SUPABASE_URL,
  SUPABASE_SECRET_KEY,
  {
    auth: {
      persistSession: false,
      autoRefreshToken: false
    }
  }
);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024
  },
  fileFilter: (req, file, cb) => {
    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/webp"
    ];

    if (!allowedTypes.includes(file.mimetype)) {
      return cb(new Error("Only JPG, PNG and WEBP images are allowed"));
    }

    cb(null, true);
  }
});

const ADMIN_USERNAME = process.env.ADMIN_USERNAME;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

if (!MONGODB_URI || !JWT_SECRET) {
  console.error("MONGODB_URI or JWT_SECRET missing");
  process.exit(1);
}

/* USER MODEL */

const userSchema = new mongoose.Schema({
  username: {
    type: String,
    lowercase: true,
    trim: true,
    unique: true,
    sparse: true,
    minlength: 3,
    maxlength: 20,
    match: /^[a-z0-9_]+$/
  },
  name: { type: String, trim: true, default: "" },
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
    maxlength: 200
  },
 avatarUrl: {
  type: String,
  default: ""
 },
  password: { type: String, required: true },
  online: { type: Boolean, default: false },
  lastSeen: { type: Date, default: Date.now }
}, { timestamps: true });

const User = mongoose.model("User", userSchema);

/* OTP MODEL */

const pendingSchema = new mongoose.Schema({
  username: String,
  name: String,
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  otpHash: { type: String, required: true },
  expiresAt: { type: Date, required: true, expires: 0 },
  lastSentAt: Date,
  attempts: { type: Number, default: 0 }
});

const PendingRegistration = mongoose.model("PendingRegistration", pendingSchema);

/* CONTACT REQUEST MODEL */

const requestSchema = new mongoose.Schema({
  sender: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  receiver: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  status: {
    type: String,
    enum: ["pending", "accepted", "rejected"],
    default: "pending"
  }
}, { timestamps: true });

requestSchema.index({ sender: 1, receiver: 1 }, { unique: true });

const ContactRequest = mongoose.model("ContactRequest", requestSchema);

/* MESSAGE MODEL */

const messageSchema = new mongoose.Schema({
  sender: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  receiver: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  text: { type: String, required: true },
  read: { type: Boolean, default: false }
}, { timestamps: true });

const Message = mongoose.model("Message", messageSchema);

/* HELPERS */

function publicUser(user) {
  return {
    id: user._id,
    username: user.username || user.name || "",
    name: user.username || user.name || "",
    email: user.email,
    bio: user.bio || "",
    avatarUrl: user.avatarUrl || ""
  };
}

function makeToken(user) {
  return jwt.sign({ id: user._id }, JWT_SECRET, { expiresIn: "30d" });
}

function auth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";

  try {
    const decoded = jwt.verify(token, JWT_SECRET);

    if (!decoded.id || decoded.role === "admin") {
      return res.status(401).json({ error: "Please login again" });
    }

    req.userId = decoded.id;
    next();
  } catch {
    return res.status(401).json({ error: "Please login again" });
  }
}

function adminAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";

  try {
    const decoded = jwt.verify(token, JWT_SECRET);

    if (decoded.role !== "admin") {
      return res.status(403).json({ error: "Admin access required" });
    }

    next();
  } catch {
    return res.status(401).json({ error: "Admin login required" });
  }
}

function validUsername(username) {
  return typeof username === "string" &&
    /^[a-z0-9_]{3,20}$/.test(username.toLowerCase());
}

async function sendOTP(email, otp, username) {
  if (!BREVO_API_KEY || !BREVO_SENDER_EMAIL) {
    throw new Error("Email service is not configured");
  }

  const response = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      "accept": "application/json",
      "api-key": BREVO_API_KEY,
      "content-type": "application/json"
    },
    body: JSON.stringify({
      sender: {
        name: BREVO_SENDER_NAME,
        email: BREVO_SENDER_EMAIL
      },
      to: [{ email }],
      subject: "ChatApp verification code",
      textContent:
        `Hello ${username}, your ChatApp verification code is ${otp}. It expires in 10 minutes.`
    })
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error("Email could not be sent: " + error);
  }
}

/* ADMIN LOGIN */

app.post("/api/admin/login", (req, res) => {
  const username = String(req.body.username || "");
  const password = String(req.body.password || "");

  if (!ADMIN_USERNAME || !ADMIN_PASSWORD) {
    return res.status(503).json({
      error: "Admin login is not configured"
    });
  }

  const suppliedUsername = Buffer.from(username);
  const expectedUsername = Buffer.from(ADMIN_USERNAME);
  const suppliedPassword = Buffer.from(password);
  const expectedPassword = Buffer.from(ADMIN_PASSWORD);

  const usernameCorrect =
    suppliedUsername.length === expectedUsername.length &&
    crypto.timingSafeEqual(suppliedUsername, expectedUsername);

  const passwordCorrect =
    suppliedPassword.length === expectedPassword.length &&
    crypto.timingSafeEqual(suppliedPassword, expectedPassword);

  if (!usernameCorrect || !passwordCorrect) {
    return res.status(401).json({ error: "Invalid admin credentials" });
  }

  const token = jwt.sign(
    { role: "admin" },
    JWT_SECRET,
    { expiresIn: "8h" }
  );

  res.json({ success: true, token });
});

/* ADMIN DASHBOARD STATS */

app.get("/api/admin/stats", adminAuth, async (req, res) => {
  try {
    const totalUsers = await User.countDocuments();
    const onlineUsers = await User.countDocuments({ online: true });

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const newToday = await User.countDocuments({
      createdAt: { $gte: today }
    });

    res.json({
      totalUsers,
      onlineUsers,
      newToday
    });
  } catch (error) {
    console.error("Admin stats error:", error);
    res.status(500).json({ error: "Could not load statistics" });
  }
});

/* ADMIN USER LIST */

app.get("/api/admin/users", adminAuth, async (req, res) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = 30;

    const users = await User.find()
      .select("username name email online lastSeen createdAt")
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit);

    const total = await User.countDocuments();

    res.json({
      users: users.map(user => ({
        _id: user._id,
        username: user.username || user.name || "",
        email: user.email,
        online: user.online,
        lastSeen: user.lastSeen,
        createdAt: user.createdAt
      })),
      total,
      page,
      pages: Math.ceil(total / limit)
    });
  } catch (error) {
    console.error("Admin users error:", error);
    res.status(500).json({ error: "Could not load users" });
  }
});

/* ADMIN DELETE USER ACCOUNT */

app.delete("/api/admin/users/:userId", adminAuth, async (req, res) => {
  try {
    const userId = req.params.userId;

    if (!mongoose.isValidObjectId(userId)) {
      return res.status(400).json({ error: "Invalid user ID" });
    }

    const user = await User.findById(userId);

    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    // End active calls
    for (const [callId, call] of activeCalls.entries()) {
      if (call.callerId === userId || call.receiverId === userId) {
        const otherId = call.callerId === userId
          ? call.receiverId
          : call.callerId;

        const otherSocket = onlineUsers.get(otherId);

        if (otherSocket) {
          io.to(otherSocket).emit("call:ended", {
            callId,
            reason: "user_deleted"
          });
        }

        activeCalls.delete(callId);
      }
    }

    // Disconnect user if online
    const socketId = onlineUsers.get(userId);

    if (socketId) {
      onlineUsers.delete(userId);
      io.sockets.sockets.get(socketId)?.disconnect(true);
    }

    // Delete messages and contact requests
    await Message.deleteMany({
      $or: [
        { sender: userId },
        { receiver: userId }
      ]
    });

    await ContactRequest.deleteMany({
      $or: [
        { sender: userId },
        { receiver: userId }
      ]
    });

    // Delete pending registration for same email
    await PendingRegistration.deleteOne({
      email: user.email
    });

    // Delete account
    await User.deleteOne({ _id: userId });

    io.emit("presence", {
      userId,
      online: false,
      lastSeen: new Date()
    });

    res.json({
      success: true,
      message: "User account deleted successfully"
    });

  } catch (error) {
    console.error("Admin delete user error:", error);
    res.status(500).json({
      error: "Could not delete user account"
    });
  }
});

/* REGISTER */

app.post("/api/register", async (req, res) => {
  try {
    let { username, name, email, password } = req.body;

    username = String(username || name || "").trim().toLowerCase();
    email = String(email || "").trim().toLowerCase();

    if (!validUsername(username)) {
      return res.status(400).json({
        error: "Username must be 3-20 characters using letters, numbers or underscore"
      });
    }

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: "Enter a valid email" });
    }

    if (!password || String(password).length < 6) {
      return res.status(400).json({
        error: "Password must be at least 6 characters"
      });
    }

    const existing = await User.findOne({
      $or: [{ username }, { email }]
    });

    if (existing) {
      return res.status(409).json({
        error: existing.email === email
          ? "Email already registered"
          : "Username already taken"
      });
    }

    const previous = await PendingRegistration.findOne({ email });

    if (
      previous &&
      Date.now() - new Date(previous.lastSentAt).getTime() < 60000
    ) {
      return res.status(429).json({
        error: "Please wait 60 seconds before requesting another OTP"
      });
    }

    const otp = String(Math.floor(100000 + Math.random() * 900000));
    const otpHash = await bcrypt.hash(otp, 10);
    const hashedPassword = await bcrypt.hash(password, 12);

    await PendingRegistration.findOneAndUpdate(
      { email },
      {
        username,
        name: username,
        email,
        password: hashedPassword,
        otpHash,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
        lastSentAt: new Date(),
        attempts: 0
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    await sendOTP(email, otp, username);

    res.json({ success: true, message: "OTP sent to your email" });
  } catch (error) {
    console.error("Register error:", error);
    res.status(500).json({
      error: "Registration failed. Please try again."
    });
  }
});

/* VERIFY OTP */

app.post("/api/verify-otp", async (req, res) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const otp = String(req.body.otp || "").trim();

    const pending = await PendingRegistration.findOne({ email });

    if (!pending || pending.expiresAt < new Date()) {
      return res.status(400).json({
        error: "OTP expired. Please register again."
      });
    }

    if (pending.attempts >= 5) {
      return res.status(429).json({
        error: "Too many attempts. Please register again."
      });
    }

    const correct = await bcrypt.compare(otp, pending.otpHash);

    if (!correct) {
      pending.attempts += 1;
      await pending.save();
      return res.status(400).json({ error: "Incorrect OTP" });
    }

    const user = await User.create({
      username: pending.username,
      name: pending.username,
      email: pending.email,
      password: pending.password
    });

    await PendingRegistration.deleteOne({ _id: pending._id });

    res.json({
      success: true,
      token: makeToken(user),
      user: publicUser(user)
    });
  } catch (error) {
    console.error("OTP verification error:", error);
    res.status(500).json({ error: "OTP verification failed" });
  }
});

/* RESEND OTP */

app.post("/api/resend-otp", async (req, res) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const pending = await PendingRegistration.findOne({ email });

    if (!pending) {
      return res.status(404).json({ error: "Registration not found" });
    }

    if (Date.now() - new Date(pending.lastSentAt).getTime() < 60000) {
      return res.status(429).json({
        error: "Please wait 60 seconds before resending"
      });
    }

    const otp = String(Math.floor(100000 + Math.random() * 900000));
    pending.otpHash = await bcrypt.hash(otp, 10);
    pending.expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    pending.lastSentAt = new Date();
    pending.attempts = 0;
    await pending.save();

    await sendOTP(email, otp, pending.username || pending.name || "User");

    res.json({ success: true, message: "New OTP sent" });
  } catch (error) {
    console.error("Resend OTP error:", error);
    res.status(500).json({ error: "Could not resend OTP" });
  }
});

/* LOGIN WITH USERNAME OR EMAIL */

app.post("/api/login", async (req, res) => {
  try {
    const identifier = String(
      req.body.identifier || req.body.email || ""
    ).trim().toLowerCase();

    const password = req.body.password;

    const user = await User.findOne({
      $or: [
        { username: identifier },
        { email: identifier }
      ]
    });

    if (!user || !(await bcrypt.compare(password || "", user.password))) {
      return res.status(401).json({
        error: "Incorrect username/email or password"
      });
    }

    res.json({
      success: true,
      token: makeToken(user),
      user: publicUser(user)
    });
  } catch (error) {
    console.error("Login error:", error);
    res.status(500).json({ error: "Login failed" });
  }
});

/* CURRENT USER */

app.get("/api/me", auth, async (req, res) => {
  try {
    const user = await User.findById(req.userId);
    if (!user) return res.status(404).json({ error: "User not found" });
    res.json(publicUser(user));
  } catch {
    res.status(500).json({ error: "Could not load profile" });
  }
});

/* PROFILE PHOTO UPLOAD */

app.post("/api/profile/photo", auth, (req, res) => {
  upload.single("photo")(req, res, async (uploadError) => {
    if (uploadError) {
      return res.status(400).json({
        error: uploadError.message || "Photo upload failed"
      });
    }

    try {
      if (!req.file) {
        return res.status(400).json({
          error: "Please select a photo"
        });
      }

      const extensions = {
        "image/jpeg": "jpg",
        "image/png": "png",
        "image/webp": "webp"
      };

      const extension = extensions[req.file.mimetype];

      if (!extension) {
        return res.status(400).json({
          error: "Only JPG, PNG and WEBP images are allowed"
        });
      }

      const filePath = `${req.userId}/${crypto.randomUUID()}.${extension}`;

      const { error: storageError } = await supabase.storage
        .from("chatapp-media")
        .upload(filePath, req.file.buffer, {
          contentType: req.file.mimetype,
          upsert: false
        });

      if (storageError) {
        console.error("Supabase upload error:", storageError);
        return res.status(500).json({
          error: "Could not upload profile photo"
        });
      }

      const { data } = supabase.storage
        .from("chatapp-media")
        .getPublicUrl(filePath);

      const user = await User.findByIdAndUpdate(
        req.userId,
        { avatarUrl: data.publicUrl },
        { new: true }
      );

      if (!user) {
        await supabase.storage
          .from("chatapp-media")
          .remove([filePath]);

        return res.status(404).json({
          error: "User not found"
        });
      }

      res.json({
        success: true,
        message: "Profile photo updated",
        user: publicUser(user)
      });

    } catch (error) {
      console.error("Profile photo error:", error);
      res.status(500).json({
        error: "Could not update profile photo"
      });
    }
  });
});

/* UPDATE PROFILE */

app.put("/api/profile", auth, async (req, res) => {
  try {
    const username = String(
      req.body.username || req.body.name || ""
    ).trim().toLowerCase();

    const bio = String(req.body.bio || "").trim();

    if (!validUsername(username)) {
      return res.status(400).json({
        error: "Invalid username. Use 3-20 letters, numbers or underscore."
      });
    }

    if (bio.length > 200) {
      return res.status(400).json({
        error: "Bio cannot exceed 200 characters"
      });
    }

    const existing = await User.findOne({
      username,
      _id: { $ne: req.userId }
    });

    if (existing) {
      return res.status(409).json({ error: "Username already taken" });
    }

    const user = await User.findByIdAndUpdate(
      req.userId,
      { username, name: username, bio },
      { new: true, runValidators: true }
    );

    res.json(publicUser(user));
  } catch (error) {
    console.error("Profile error:", error);
    res.status(500).json({ error: "Could not update profile" });
  }
});

/* CHANGE EMAIL */

app.put("/api/profile/email", auth, async (req, res) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: "Enter a valid email" });
    }

    const existing = await User.findOne({
      email,
      _id: { $ne: req.userId }
    });

    if (existing) {
      return res.status(409).json({ error: "Email already in use" });
    }

    const user = await User.findByIdAndUpdate(
      req.userId,
      { email },
      { new: true }
    );

    res.json(publicUser(user));
  } catch (error) {
    res.status(500).json({ error: "Could not change email" });
  }
});

/* CHANGE PASSWORD */

app.put("/api/profile/password", auth, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    const user = await User.findById(req.userId);

    if (!user || !(await bcrypt.compare(currentPassword || "", user.password))) {
      return res.status(400).json({
        error: "Current password is incorrect"
      });
    }

    if (!newPassword || newPassword.length < 6) {
      return res.status(400).json({
        error: "New password must be at least 6 characters"
      });
    }

    user.password = await bcrypt.hash(newPassword, 12);
    await user.save();

    res.json({
      success: true,
      message: "Password changed successfully"
    });
  } catch (error) {
    res.status(500).json({ error: "Could not change password" });
  }
});

/* USER SEARCH */

app.get("/api/users/search", auth, async (req, res) => {
  try {
    const q = String(req.query.q || "").trim().toLowerCase();

    if (q.length < 1) return res.json([]);

    const users = await User.find({
      _id: { $ne: req.userId },
      $or: [
        { username: { $regex: q, $options: "i" } },
        { name: { $regex: q, $options: "i" } }
      ]
    })
      .select("username name email online lastSeen avatarUrl")
      .limit(30);

    res.json(users.map(user => ({
      id: user._id,
      username: user.username || user.name || "",
      name: user.username || user.name || "",
      email: user.email,
      online: user.online,
      lastSeen: user.lastSeen,
      avatarUrl: user.avatarUrl || ""
    })));
  } catch (error) {
    res.status(500).json({ error: "Search failed" });
  }
});

/* ACCEPTED CONTACTS */

app.get("/api/users", auth, async (req, res) => {
  try {
    const requests = await ContactRequest.find({
      status: "accepted",
      $or: [{ sender: req.userId }, { receiver: req.userId }]
    });

    const ids = requests.map(r =>
      String(r.sender) === String(req.userId) ? r.receiver : r.sender
    );

    const users = await User.find({ _id: { $in: ids } })
      .select("username name email online lastSeen avatarUrl");

    res.json(users.map(user => ({
      id: user._id,
      username: user.username || user.name || "",
      name: user.username || user.name || "",
      email: user.email,
      online: user.online,
      lastSeen: user.lastSeen,
      avatarUrl: user.avatarUrl || ""
    })));
  } catch (error) {
    res.status(500).json({ error: "Could not load contacts" });
  }
});

/* SEND CONTACT REQUEST */

app.post("/api/contacts/request/:userId", auth, async (req, res) => {
  try {
    if (String(req.userId) === String(req.params.userId)) {
      return res.status(400).json({ error: "You cannot add yourself" });
    }

    const receiver = await User.findById(req.params.userId);
    if (!receiver) return res.status(404).json({ error: "User not found" });

    const existing = await ContactRequest.findOne({
      $or: [
        { sender: req.userId, receiver: receiver._id },
        { sender: receiver._id, receiver: req.userId }
      ]
    });

    if (existing) {
      if (existing.status === "accepted") {
        return res.status(400).json({ error: "Already a contact" });
      }
      if (existing.status === "pending") {
        return res.status(400).json({ error: "Request already exists" });
      }
      await ContactRequest.deleteOne({ _id: existing._id });
    }

    await ContactRequest.create({
      sender: req.userId,
      receiver: receiver._id
    });

    res.json({ success: true, message: "Contact request sent" });
  } catch (error) {
    res.status(500).json({ error: "Could not send request" });
  }
});

/* INCOMING CONTACT REQUESTS */

app.get("/api/contacts/requests", auth, async (req, res) => {
  try {
    const requests = await ContactRequest.find({
      receiver: req.userId,
      status: "pending"
    }).populate("sender", "username name email");

    res.json(requests.map(r => ({
      id: r._id,
      sender: {
        id: r.sender._id,
        username: r.sender.username || r.sender.name || "",
        name: r.sender.username || r.sender.name || "",
        email: r.sender.email
      }
    })));
  } catch (error) {
    res.status(500).json({ error: "Could not load requests" });
  }
});

/* ACCEPT OR REJECT REQUEST */

app.put("/api/contacts/request/:requestId", auth, async (req, res) => {
  try {
    const action = req.body.action;

    if (!["accept", "reject"].includes(action)) {
      return res.status(400).json({ error: "Invalid action" });
    }

    const request = await ContactRequest.findOne({
      _id: req.params.requestId,
      receiver: req.userId,
      status: "pending"
    });

    if (!request) {
      return res.status(404).json({ error: "Request not found" });
    }

    request.status = action === "accept" ? "accepted" : "rejected";
    await request.save();

    res.json({ success: true, message: `Request ${action}ed` });
  } catch (error) {
    res.status(500).json({ error: "Could not update request" });
  }
});

/* CHECK CONTACT ACCESS */

async function areContacts(userA, userB) {
  const request = await ContactRequest.findOne({
    status: "accepted",
    $or: [
      { sender: userA, receiver: userB },
      { sender: userB, receiver: userA }
    ]
  });

  return !!request;
}

/* GET MESSAGES */

app.get("/api/messages/:userId", auth, async (req, res) => {
  try {
    const otherId = req.params.userId;

    if (!(await areContacts(req.userId, otherId))) {
      return res.status(403).json({
        error: "You are not connected with this user"
      });
    }

    const messages = await Message.find({
      $or: [
        { sender: req.userId, receiver: otherId },
        { sender: otherId, receiver: req.userId }
      ]
    }).sort({ createdAt: 1 }).limit(500);

    await Message.updateMany(
      { sender: otherId, receiver: req.userId, read: false },
      { read: true }
    );

    res.json(messages.map(m => ({
      id: m._id,
      sender: m.sender,
      receiver: m.receiver,
      text: m.text,
      read: m.read,
      createdAt: m.createdAt
    })));
  } catch (error) {
    res.status(500).json({ error: "Could not load messages" });
  }
});

/* SOCKET.IO AUTH */

const onlineUsers = new Map();

// ACTIVE VOICE AND VIDEO CALLS
const activeCalls = new Map();

io.use((socket, next) => {
  try {
    const token = socket.handshake.auth?.token;
    const decoded = jwt.verify(token, JWT_SECRET);

    if (!decoded.id || decoded.role === "admin") {
      return next(new Error("Authentication failed"));
    }

    socket.userId = decoded.id;
    next();
  } catch {
    next(new Error("Authentication failed"));
  }
});

io.on("connection", async (socket) => {
  const userId = String(socket.userId);
  onlineUsers.set(userId, socket.id);

  await User.findByIdAndUpdate(userId, {
    online: true,
    lastSeen: new Date()
  });

  io.emit("presence", {
    userId,
    online: true,
    lastSeen: new Date()
  });

  socket.on("send_message", async (data) => {
    try {
      const receiverId = data?.receiverId;
      const messageText = String(data?.text || "").trim();

      if (!receiverId || !messageText || messageText.length > 5000) return;
      if (!(await areContacts(userId, receiverId))) return;

      const message = await Message.create({
        sender: userId,
        receiver: receiverId,
        text: messageText
      });

      const payload = {
        id: message._id,
        sender: userId,
        receiver: String(receiverId),
        text: message.text,
        read: false,
        createdAt: message.createdAt
      };

      socket.emit("message", payload);

      const receiverSocket = onlineUsers.get(String(receiverId));
      if (receiverSocket) {
        io.to(receiverSocket).emit("message", payload);
      }
    } catch (error) {
      console.error("Message error:", error);
    }
  });

  socket.on("typing", async (data) => {
    try {
      const receiverId = String(data?.receiverId || "");
      if (!receiverId || !(await areContacts(userId, receiverId))) return;

      const receiverSocket = onlineUsers.get(receiverId);
      if (receiverSocket) {
        io.to(receiverSocket).emit("typing", {
          userId,
          typing: !!data.typing
        });
      }
    } catch (error) {
      console.error("Typing error:", error);
    }
  });
  
   /* START VOICE / VIDEO CALL */

socket.on("call:request", async (data) => {
  try {
    const receiverId = String(data?.receiverId || "");
    const type = data?.type;

    if (!receiverId || receiverId === userId) return;
    if (!["audio", "video"].includes(type)) return;

    if (!(await areContacts(userId, receiverId))) {
      socket.emit("call:error", { message: "Contact access required" });
      return;
    }

    const receiverSocket = onlineUsers.get(receiverId);

    if (!receiverSocket) {
      socket.emit("call:error", { message: "User is offline" });
      return;
    }

    const busy = [...activeCalls.values()].some(call =>
      call.callerId === userId ||
      call.receiverId === userId ||
      call.callerId === receiverId ||
      call.receiverId === receiverId
    );

    if (busy) {
      socket.emit("call:error", { message: "User is busy" });
      return;
    }

    const callId = crypto.randomUUID();

    activeCalls.set(callId, {
      callerId: userId,
      receiverId,
      callerSocketId: socket.id,
      receiverSocketId: receiverSocket,
      type,
      status: "ringing"
    });

    io.to(receiverSocket).emit("call:incoming", {
      callId,
      callerId: userId,
      type
    });

    socket.emit("call:outgoing", {
      callId,
      receiverId,
      type
    });

  } catch (error) {
    console.error("Call request error:", error);
  }
});
   
   /* ACCEPT CALL */

socket.on("call:accept", (data) => {
  const callId = String(data?.callId || "");
  const call = activeCalls.get(callId);

  if (!call || call.receiverId !== userId || call.status !== "ringing") return;

  call.status = "accepted";

  io.to(call.callerSocketId).emit("call:accepted", {
    callId
  });
});
  
  /* REJECT CALL */

socket.on("call:reject", (data) => {
  const callId = String(data?.callId || "");
  const call = activeCalls.get(callId);

  if (!call || call.receiverId !== userId || call.status !== "ringing") return;

  io.to(call.callerSocketId).emit("call:rejected", {
    callId
  });

  activeCalls.delete(callId);
});
 
 /* WEBRTC OFFER */

socket.on("call:offer", (data) => {
  const callId = String(data?.callId || "");
  const call = activeCalls.get(callId);

  if (!call || call.callerId !== userId || call.status !== "accepted") return;
  if (!data.offer || typeof data.offer !== "object") return;

  io.to(call.receiverSocketId).emit("call:offer", {
    callId,
    offer: data.offer
  });
});

/* WEBRTC ANSWER */

socket.on("call:answer", (data) => {
  const callId = String(data?.callId || "");
  const call = activeCalls.get(callId);

  if (!call || call.receiverId !== userId || call.status !== "accepted") return;
  if (!data.answer || typeof data.answer !== "object") return;

  io.to(call.callerSocketId).emit("call:answer", {
    callId,
    answer: data.answer
  });
});

/* ICE CANDIDATES */

socket.on("call:ice", (data) => {
  const callId = String(data?.callId || "");
  const call = activeCalls.get(callId);

  if (!call || call.status !== "accepted") return;
  if (call.callerId !== userId && call.receiverId !== userId) return;
  if (!data.candidate || typeof data.candidate !== "object") return;

  const otherId = call.callerId === userId
    ? call.receiverId
    : call.callerId;

  const targetSocket = onlineUsers.get(otherId);

  if (targetSocket) {
    io.to(targetSocket).emit("call:ice", {
      callId,
      candidate: data.candidate
    });
  }
});

/* END CALL */

socket.on("call:end", (data) => {
  const callId = String(data?.callId || "");
  const call = activeCalls.get(callId);

  if (!call) return;

  if (call.callerId !== userId && call.receiverId !== userId) return;

  const otherId = call.callerId === userId
    ? call.receiverId
    : call.callerId;

  const otherSocket = onlineUsers.get(otherId);

  if (otherSocket) {
    io.to(otherSocket).emit("call:ended", {
      callId,
      reason: "ended"
    });
  }

  activeCalls.delete(callId);
});

  socket.on("disconnect", async () => {

  /* END ACTIVE CALLS ON DISCONNECT */

for (const [callId, call] of activeCalls.entries()) {
  if (call.callerId === userId || call.receiverId === userId) {
    const otherId = call.callerId === userId
      ? call.receiverId
      : call.callerId;

    const otherSocket = onlineUsers.get(otherId);

    if (otherSocket) {
      io.to(otherSocket).emit("call:ended", {
        callId,
        reason: "disconnected"
      });
    }

    activeCalls.delete(callId);
  }
}

    if (onlineUsers.get(userId) === socket.id) {
      onlineUsers.delete(userId);

      await User.findByIdAndUpdate(userId, {
        online: false,
        lastSeen: new Date()
      });

      io.emit("presence", {
        userId,
        online: false,
        lastSeen: new Date()
      });
    }
  });
});

/* DATABASE + SERVER */

mongoose.connect(MONGODB_URI)
  .then(() => {
    console.log("MongoDB connected");

    server.listen(PORT, () => {
      console.log(`ChatApp running on port ${PORT}`);
    });
  })
  .catch(error => {
    console.error("MongoDB connection error:", error);
    process.exit(1);
  });
