
let token = sessionStorage.getItem("chat_token");
let me = JSON.parse(sessionStorage.getItem("chat_user") || "null");

let socket = null, current = null, users = [];
let typingTimer = null;
let signup = false;
let pendingEmail = "";

const $ = id => document.getElementById(id);

const auth = $("auth");
const app = $("app");
const authBtn = $("authBtn");
const sw = $("switch");

function showApp() {
  auth.classList.add("hidden");
  app.classList.remove("hidden");
  connect();
  loadUsers();
}

function showAuth() {
  auth.classList.remove("hidden");
  app.classList.add("hidden");
}

if (token && me) showApp();
else showAuth();

function setMode(nextMode = !signup) {
  signup = nextMode;

  auth.classList.toggle("signup", signup);
  $("authTitle").textContent = signup ? "Create account" : "Welcome back";
  $("authSub").textContent = signup
    ? "Create your ChatApp account"
    : "Login to continue chatting";

  authBtn.textContent = signup ? "Sign up" : "Login";

  sw.innerHTML = signup
    ? 'Already have an account? <b>Login</b>'
    : "Don't have an account? <b>Sign up</b>";
}

setMode(false);

sw.onclick = () => {
  $("otpSection").classList.add("hidden");
  $("authFields").classList.remove("hidden");
  $("error").textContent = "";
  setMode();
};

function showError(message) {
  $("error").textContent = message || "Something went wrong.";
}

function saveLogin(data) {
  token = data.token;
  me = data.user;

  sessionStorage.setItem("chat_token", token);
  sessionStorage.setItem("chat_user", JSON.stringify(me));

  $("otpSection").classList.add("hidden");
  $("authFields").classList.remove("hidden");

  showApp();
}

authBtn.onclick = async () => {
  const body = {
    name: $("name").value.trim(),
    email: $("email").value.trim(),
    password: $("password").value
  };

  if (!body.email || !body.password || (signup && !body.name)) {
    showError("Please fill in all required fields.");
    return;
  }

  authBtn.disabled = true;
  showError("");

  try {
    const response = await fetch(signup ? "/api/register" : "/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });

    const data = await response.json();

    if (!response.ok) {
      showError(data.error || "Request failed.");
      return;
    }

    if (signup) {
      pendingEmail = body.email;

      $("otpEmailNote").textContent =
        "We sent a verification code to " + pendingEmail;

      $("authFields").classList.add("hidden");
      $("otpSection").classList.remove("hidden");
      $("otpInput").value = "";
      $("error").textContent = "";

      return;
    }

    saveLogin(data);

  } catch (error) {
    showError("Network error. Please try again.");
  } finally {
    authBtn.disabled = false;
  }
};

/* VERIFY OTP */

$("verifyOtpBtn").onclick = async () => {
  const otp = $("otpInput").value.trim();

  if (!/^\d{6}$/.test(otp)) {
    showError("Please enter the 6-digit OTP.");
    return;
  }

  $("verifyOtpBtn").disabled = true;
  showError("");

  try {
    const response = await fetch("/api/verify-otp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: pendingEmail,
        otp
      })
    });

    const data = await response.json();

    if (!response.ok) {
      showError(data.error || "OTP verification failed.");
      return;
    }

    saveLogin(data);

  } catch (error) {
    showError("Network error. Please try again.");
  } finally {
    $("verifyOtpBtn").disabled = false;
  }
};

/* RESEND OTP */

$("resendOtpBtn").onclick = async () => {
  if (!pendingEmail) {
    showError("Please start signup again.");
    return;
  }

  $("resendOtpBtn").disabled = true;
  showError("");

  try {
    const response = await fetch("/api/resend-otp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: pendingEmail })
    });

    const data = await response.json();

    if (!response.ok) {
      showError(data.error || "Could not resend OTP.");
      return;
    }

    showError(data.message || "A new OTP has been sent.");

  } catch (error) {
    showError("Network error. Please try again.");
  } finally {
    $("resendOtpBtn").disabled = false;
  }
};

/* BACK TO SIGNUP */

$("backToSignupBtn").onclick = () => {
  $("otpSection").classList.add("hidden");
  $("authFields").classList.remove("hidden");
  $("error").textContent = "";
  $("otpInput").value = "";
  setMode(true);
};

$("logout").onclick = () => {
  sessionStorage.removeItem("chat_token");
  sessionStorage.removeItem("chat_user");

  if (socket) socket.disconnect();

  location.reload();
};

// Old mobile back button removed

async function loadUsers() {
  const r = await fetch("/api/users", {
    headers: { Authorization: "Bearer " + token }
  });

  users = await r.json();
  renderUsers(users);
}

function renderUsers(list) {
  $("users").innerHTML = list.map(u => `
    <div class="user ${current && current._id === u._id ? "active" : ""}" data-id="${u._id}">
      <div class="avatar">${escapeHtml(u.name[0].toUpperCase())}</div>
      <div class="uinfo">
        <b>${escapeHtml(u.name)}</b>
        <small>${u.online ? '<span class="dot"></span>online' : 'offline'}</small>
      </div>
    </div>
  `).join("");

  document.querySelectorAll(".user").forEach(x => {
    x.onclick = () => openChat(x.dataset.id);
  });
}

$("search").oninput = e => {
  let q = e.target.value.toLowerCase();
  renderUsers(users.filter(u => u.name.toLowerCase().includes(q)));
};

async function openChat(id) {
  current = users.find(u => String(u._id) === String(id));
  if (!current) return;

  renderUsers(users);

  $("chatName").textContent = current.name;
  $("chatAvatar").textContent = current.name[0].toUpperCase();
  $("chatStatus").textContent = current.online ? "online" : "offline";
  $("message").disabled = false;
  $("send").disabled = false;
  $("messages").innerHTML = "";

  if (innerWidth <= 700) {
    $("app").querySelector(".sidebar").classList.add("mobile-hide");
    $("app").querySelector(".chat").classList.add("mobile-show");
  }

  const r = await fetch("/api/messages/" + id, {
    headers: { Authorization: "Bearer " + token }
  });

  (await r.json()).forEach(addMessage);
  scroll();
}

function addMessage(m) {
  let div = document.createElement("div");

  div.className = "bubble " +
    (String(m.sender) === String(me.id) ? "out" : "in");

  let t = new Date(m.createdAt).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit"
  });

  div.innerHTML = escapeHtml(m.text) +
    `<small>${t} ${String(m.sender) === String(me.id) ? "✓✓" : ""}</small>`;

  $("messages").appendChild(div);
}

$("form").onsubmit = e => {
  e.preventDefault();

  let text = $("message").value.trim();

  if (!text || !current || !socket) return;

  socket.emit("send_message", {
    receiverId: current._id,
    text
  });

  socket.emit("typing", {
    receiverId: current._id,
    typing: false
  });

  $("message").value = "";
};

$("message").oninput = () => {
  if (!current || !socket) return;

  socket.emit("typing", {
    receiverId: current._id,
    typing: true
  });

  clearTimeout(typingTimer);

  typingTimer = setTimeout(() => {
    socket.emit("typing", {
      receiverId: current._id,
      typing: false
    });
  }, 700);
};

function connect() {
  if (socket) socket.disconnect();

  socket = io({ auth: { token } });

  socket.on("message", m => {
    if (
      current &&
      (String(m.sender) === String(current._id) ||
       String(m.receiver) === String(current._id))
    ) {
      addMessage(m);
      scroll();
    }
  });

  socket.on("presence", p => {
    let u = users.find(x => String(x._id) === String(p.userId));

    if (u) {
      u.online = p.online;
      renderUsers(users);

      if (current && String(current._id) === String(p.userId)) {
        $("chatStatus").textContent = p.online ? "online" : "offline";
      }
    }
  });

  socket.on("typing", data => {
    if (current && String(data.userId) === String(current._id)) {
      $("chatStatus").textContent = data.typing
        ? "typing..."
        : (current.online ? "online" : "offline");
    }
  });
}

function scroll() {
  $("messages").scrollTop = $("messages").scrollHeight;
}

function escapeHtml(s) {
  let d = document.createElement("div");
  d.textContent = s;
  return d.innerHTML;
}

/* ===== CHATAPP EXTRA FEATURES ===== */

function openFeaturePanel(id) {
  const panel = $(id);
  if (panel) panel.classList.remove("hidden");
}

function closeFeaturePanel(id) {
  const panel = $(id);
  if (panel) panel.classList.add("hidden");
}

/* Profile */

$("profileBtn").onclick = () => {
  if (me) {
    $("profileName").textContent = me.name || "My Profile";
    $("profileEmail").textContent = me.email || "";
    $("myAvatar").textContent = (me.name || "M")[0].toUpperCase();
    $("profileAvatar").textContent = (me.name || "M")[0].toUpperCase();
    $("profileAbout").textContent = me.bio || "";
  }

  openFeaturePanel("profilePanel");
};

/* Settings */

$("settingsBtn").onclick = () => {
  openFeaturePanel("settingsPanel");
};

/* Voice Control */

$("voiceControlBtn")?.addEventListener("click", () => {
  openFeaturePanel("voiceControlPanel");
});

$("startVoiceBtn")?.addEventListener("click", () => {
  if (!("webkitSpeechRecognition" in window) && !("SpeechRecognition" in window)) {
    alert("Voice recognition is not supported in this browser.");
    return;
  }

  const SpeechRecognition =
    window.SpeechRecognition || window.webkitSpeechRecognition;

  const recognition = new SpeechRecognition();

  recognition.lang = "en-US";
  recognition.continuous = false;
  recognition.interimResults = false;

  recognition.onstart = () => {
    alert("🎙️ Listening...");
  };

  recognition.onresult = event => {
    const command = event.results[0][0].transcript.toLowerCase().trim();

    if (command.includes("close") || command.includes("exit")) {
      window.location.href = "about:blank";
    } else {
      alert("You said: " + command);
    }
  };

  recognition.onerror = () => {
    alert("Voice recognition failed. Please try again.");
  };

  recognition.start();
});

/* Voice Control ON/OFF */

let voiceEnabled = false;

$("voiceToggleBtn")?.addEventListener("click", () => {
  voiceEnabled = !voiceEnabled;

  $("voiceToggleBtn").textContent = voiceEnabled
    ? "🔴 Turn Voice Control OFF"
    : "🎤 Turn Voice Control ON";

  $("voiceStatus").textContent = voiceEnabled
    ? "Voice Control is ON"
    : "Voice Control is OFF";
});

/* Save Voice Command */

$("saveVoiceCommandBtn")?.addEventListener("click", () => {
  const command = $("voiceCommandInput").value.trim();

  if (!command) {
    alert("Please enter a voice command.");
    return;
  }

  sessionStorage.setItem("voice_command", command.toLowerCase());

  $("voiceStatus").textContent = 'Command saved: "' + command + '"';

  alert("Voice command saved successfully!");
});

/* Voice Recognition */

let recognition = null;

if ("webkitSpeechRecognition" in window || "SpeechRecognition" in window) {
  const SpeechRecognition =
    window.SpeechRecognition || window.webkitSpeechRecognition;

  recognition = new SpeechRecognition();
  recognition.lang = "en-IN";
  recognition.continuous = false;
  recognition.interimResults = false;

  recognition.onresult = event => {
    const spokenText = event.results[0][0].transcript.trim().toLowerCase();

    const savedCommand =
      sessionStorage.getItem("voice_command")?.trim().toLowerCase();

    if (savedCommand && spokenText.includes(savedCommand)) {
      alert("Voice command detected!");
    }
  };

  recognition.onerror = () => {
    $("voiceStatus").textContent = "Microphone error. Try again.";
  };
}

/* Status */

$("statusBtn").onclick = () => {
  openFeaturePanel("statusPanel");
};

/* Entertainment */

$("entertainmentBtn").onclick = () => {
  openFeaturePanel("entertainmentPanel");
};

/* Close buttons */

document.querySelectorAll("[data-close]").forEach(button => {
  button.onclick = () => {
    closeFeaturePanel(button.dataset.close);
  };
});

/* Account */

$("accountBtn")?.addEventListener("click", () => {
  openFeaturePanel("accountPanel");
});

/* Edit Profile from Profile */

$("editProfileBtn")?.addEventListener("click", () => {
  $("profileNameInput").value = me?.name || "";
  $("profileBioInput").value = me?.bio || "";

  openFeaturePanel("editProfilePanel");
});

/* Edit Profile from Account */

$("accountEditProfileBtn")?.addEventListener("click", () => {
  $("profileNameInput").value = me?.name || "";
  $("profileBioInput").value = me?.bio || "";

  openFeaturePanel("editProfilePanel");
});

/* Save Profile */

$("saveProfileBtn")?.addEventListener("click", async () => {
  const name = $("profileNameInput").value.trim();
  const bio = $("profileBioInput").value.trim();

  if (!name) {
    alert("Please enter your name.");
    return;
  }

  if (bio.length > 200) {
    alert("Bio must be 200 characters or less.");
    return;
  }

  try {
    const response = await fetch("/api/profile", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + token
      },
      body: JSON.stringify({ name, bio })
    });

    const data = await response.json();

    if (!response.ok) {
      alert(data.error || "Profile update failed.");
      return;
    }

    me = data.user;

    sessionStorage.setItem("chat_user", JSON.stringify(me));

    $("profileName").textContent = me.name;
    $("profileEmail").textContent = me.email;
    $("profileAbout").textContent = me.bio;

    $("myAvatar").textContent = me.name[0].toUpperCase();
    $("profileAvatar").textContent = me.name[0].toUpperCase();

    closeFeaturePanel("editProfilePanel");

    alert("Profile saved successfully!");

  } catch (error) {
    alert("Something went wrong. Please try again.");
  }
});

/* Change Email */

$("changeEmailBtn")?.addEventListener("click", async () => {
  const newEmail = prompt("Enter your new email:");

  if (!newEmail) return;

  const email = newEmail.trim();

  if (!email.includes("@")) {
    alert("Please enter a valid email.");
    return;
  }

  try {
    const response = await fetch("/api/profile/email", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + token
      },
      body: JSON.stringify({ email })
    });

    const data = await response.json();

    if (!response.ok) {
      alert(data.error || "Email change failed.");
      return;
    }

    me = data.user;

    sessionStorage.setItem("chat_user", JSON.stringify(me));

    $("profileEmail").textContent = me.email;

    alert("Email changed successfully!");

  } catch (error) {
    alert("Something went wrong. Please try again.");
  }
});

/* Change Password */

document.querySelectorAll(".accountContent .panelAction").forEach(button => {
  if (button.textContent.includes("Change Password")) {
    button.addEventListener("click", async () => {
      const currentPassword = prompt("Enter your current password:");
      if (!currentPassword) return;

      const newPassword = prompt("Enter your new password (minimum 6 characters):");
      if (!newPassword) return;

      if (newPassword.length < 6) {
        alert("New password must be at least 6 characters.");
        return;
      }

      const confirmPassword = prompt("Confirm your new password:");

      if (confirmPassword !== newPassword) {
        alert("Passwords do not match.");
        return;
      }

      try {
        const response = await fetch("/api/profile/password", {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + token
          },
          body: JSON.stringify({
            currentPassword,
            newPassword
          })
        });

        const data = await response.json();

        if (!response.ok) {
          alert(data.error || "Password change failed.");
          return;
        }

        alert("Password changed successfully!");

      } catch (error) {
        alert("Network error. Please try again.");
      }
    });
  }
});

/* Status */

document.querySelector(".statusAdd")?.addEventListener("click", () => {
  alert("Status creation will be added next.");
});

/* Entertainment */

document.querySelectorAll(".entCard").forEach(card => {
  card.addEventListener("click", () => {
    alert("Entertainment section will be added next.");
  });
});
