 
let token = sessionStorage.getItem("chat_token");
let me = JSON.parse(sessionStorage.getItem("chat_user") || "null");

let socket = null;
let current = null;
let users = [];
let searchTimer = null;
let typingTimer = null;
let signup = false;
let pendingEmail = "";

const $ = id => document.getElementById(id);

const auth = $("auth");
const app = $("app");
const authBtn = $("authBtn");
const sw = $("switch");

function authHeaders() {
  return { Authorization: "Bearer " + token };
}

function displayName(user) {
  return user?.username || user?.name || "User";
}

function showApp() {
  auth.classList.add("hidden");
  app.classList.remove("hidden");

  if (me) {
    $("myAvatar").textContent = displayName(me)[0].toUpperCase();
  }

  connect();
  loadUsers();
  loadRequests();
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

  $("username").classList.toggle("hidden", !signup);
  $("email").classList.toggle("hidden", !signup);
  $("identifier").classList.toggle("hidden", signup);

  $("username").required = signup;
  $("email").required = signup;

  authBtn.textContent = signup ? "Sign up" : "Login";

  sw.innerHTML = signup
    ? "Already have an account? <b>Login</b>"
    : "Don't have an account? <b>Sign up</b>";
}

setMode(false);

sw.onclick = () => {
  $("otpSection").classList.add("hidden");
  $("authFields").classList.remove("hidden");
  showError("");
  setMode();
};

function showError(message) {
  $("error").textContent = message || "";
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
  const username = $("username").value.trim().toLowerCase();
  const email = $("email").value.trim().toLowerCase();
  const password = $("password").value;
  const identifier = $("identifier").value.trim().toLowerCase();

  if (signup && (!username || !email || !password)) {
    showError("Please fill in all fields.");
    return;
  }

  if (!signup && (!identifier || !password)) {
    showError("Enter your username/email and password.");
    return;
  }

  if (signup && !/^[a-z0-9_]{3,20}$/.test(username)) {
    showError("Username must be 3-20 characters (letters, numbers, underscore).");
    return;
  }

  if (password.length < 6) {
    showError("Password must be at least 6 characters.");
    return;
  }

  authBtn.disabled = true;
  showError("");

  try {
    const body = signup
      ? { username, email, password }
      : { identifier, password };

    const response = await fetch(
      signup ? "/api/register" : "/api/login",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      }
    );

    const data = await response.json();

    if (!response.ok) {
      showError(data.error || "Request failed.");
      return;
    }

    if (signup) {
      pendingEmail = email;

      $("otpEmailNote").textContent =
        "We sent a verification code to " + pendingEmail;

      $("authFields").classList.add("hidden");
      $("otpSection").classList.remove("hidden");
      $("otpInput").value = "";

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
      body: JSON.stringify({ email: pendingEmail, otp })
    });

    const data = await response.json();

    if (!response.ok) {
      showError(data.error || "OTP verification failed.");
      return;
    }

    saveLogin(data);

  } catch {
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

    showError(
      response.ok
        ? data.message || "New OTP sent."
        : data.error || "Could not resend OTP."
    );

  } catch {
    showError("Network error. Please try again.");
  } finally {
    $("resendOtpBtn").disabled = false;
  }
};

/* BACK TO SIGNUP */

$("backToSignupBtn").onclick = () => {
  $("otpSection").classList.add("hidden");
  $("authFields").classList.remove("hidden");
  $("otpInput").value = "";
  showError("");
  setMode(true);
};

/* LOGOUT */

function logout() {
  sessionStorage.removeItem("chat_token");
  sessionStorage.removeItem("chat_user");

  if (socket) socket.disconnect();

  location.reload();
}

$("logout").onclick = logout;
$("accountLogoutBtn")?.addEventListener("click", logout);

/* LOAD CONTACTS */

async function loadUsers() {
  try {
    const response = await fetch("/api/users", {
      headers: authHeaders()
    });

    if (!response.ok) return;

    users = await response.json();

    users = users.map(u => ({
      ...u,
      _id: u._id || u.id,
      username: u.username || u.name || "User",
      name: u.username || u.name || "User"
    }));

    renderUsers(users);

  } catch (error) {
    console.error("Contacts error:", error);
  }
}

/* RENDER CONTACTS */

function renderUsers(list) {
  $("users").innerHTML = list.map(u => `
    <div class="user ${current && String(current._id) === String(u._id) ? "active" : ""}"
         data-id="${escapeHtml(String(u._id))}">
      <div class="avatar">${escapeHtml(displayName(u)[0].toUpperCase())}</div>
      <div class="uinfo">
        <b>${escapeHtml(displayName(u))}</b>
        <small>${u.online ? '<span class="dot"></span>online' : 'offline'}</small>
      </div>
    </div>
  `).join("");

  document.querySelectorAll("#users .user").forEach(element => {
    element.onclick = () => openChat(element.dataset.id);
  });
}

/* SEARCH USERS */

$("search").oninput = () => {
  clearTimeout(searchTimer);

  const q = $("search").value.trim();

  if (!q) {
    $("searchResults").innerHTML = "";
    return;
  }

  searchTimer = setTimeout(() => searchUsers(q), 300);
};

async function searchUsers(q) {
  try {
    const response = await fetch(
      "/api/users/search?q=" + encodeURIComponent(q),
      { headers: authHeaders() }
    );

    const results = await response.json();

    if (!response.ok) {
      $("searchResults").textContent = results.error || "Search failed";
      return;
    }

    $("searchResults").innerHTML = results.map(u => `
      <div class="user searchUser">
        <div class="avatar">${escapeHtml(displayName(u)[0].toUpperCase())}</div>
        <div class="uinfo">
          <b>${escapeHtml(displayName(u))}</b>
          <small>${escapeHtml(u.email || "")}</small>
        </div>
        <button class="addContactBtn" data-id="${escapeHtml(String(u.id))}">
          Add
        </button>
      </div>
    `).join("");

    if (!results.length) {
      $("searchResults").innerHTML = "<p>No users found.</p>";
    }

    document.querySelectorAll(".addContactBtn").forEach(button => {
      button.onclick = () => sendContactRequest(button.dataset.id, button);
    });

  } catch {
    $("searchResults").textContent = "Search failed. Try again.";
  }
}

/* SEND CONTACT REQUEST */

async function sendContactRequest(id, button) {
  button.disabled = true;

  try {
    const response = await fetch("/api/contacts/request/" + id, {
      method: "POST",
      headers: authHeaders()
    });

    const data = await response.json();

    if (!response.ok) {
      alert(data.error || "Could not send request.");
      button.disabled = false;
      return;
    }

    button.textContent = "Sent";
    alert("Contact request sent!");

  } catch {
    button.disabled = false;
    alert("Network error.");
  }
}

/* LOAD INCOMING REQUESTS */

async function loadRequests() {
  try {
    const response = await fetch("/api/contacts/requests", {
      headers: authHeaders()
    });

    if (!response.ok) return;

    const requests = await response.json();

    $("requests").innerHTML = requests.map(r => `
      <div class="user">
        <div class="uinfo">
          <b>${escapeHtml(r.sender.username || r.sender.name || "User")}</b>
        </div>
        <button class="acceptRequest" data-id="${escapeHtml(String(r.id))}">Accept</button>
        <button class="rejectRequest" data-id="${escapeHtml(String(r.id))}">Reject</button>
      </div>
    `).join("");

    document.querySelectorAll(".acceptRequest").forEach(button => {
      button.onclick = () => updateRequest(button.dataset.id, "accept");
    });

    document.querySelectorAll(".rejectRequest").forEach(button => {
      button.onclick = () => updateRequest(button.dataset.id, "reject");
    });

  } catch (error) {
    console.error("Request loading error:", error);
  }
}

async function updateRequest(id, action) {
  try {
    const response = await fetch("/api/contacts/request/" + id, {
      method: "PUT",
      headers: {
        ...authHeaders(),
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ action })
    });

    const data = await response.json();

    if (!response.ok) {
      alert(data.error || "Request update failed.");
      return;
    }

    await loadRequests();
    await loadUsers();

  } catch {
    alert("Network error.");
  }
}

/* OPEN CHAT */

async function openChat(id) {
  current = users.find(u => String(u._id) === String(id));
  if (!current) return;

  renderUsers(users);

  $("chatName").textContent = displayName(current);
  $("chatAvatar").textContent = displayName(current)[0].toUpperCase();
  $("chatStatus").textContent = current.online ? "online" : "offline";

  $("message").disabled = false;
  $("send").disabled = false;
  $("messages").innerHTML = "";

  if (innerWidth <= 700) {
    $("app").querySelector(".sidebar").classList.add("mobile-hide");
    $("app").querySelector(".chat").classList.add("mobile-show");
  }

  try {
    const response = await fetch("/api/messages/" + id, {
      headers: authHeaders()
    });

    const data = await response.json();

    if (!response.ok) {
      $("messages").textContent = data.error || "Could not load messages.";
      return;
    }

    $("messages").innerHTML = "";
    data.forEach(addMessage);
    scroll();

  } catch {
    $("messages").textContent = "Network error loading messages.";
  }
}

/* MOBILE BACK */

$("mobileBackBtn").onclick = () => {
  $("app").querySelector(".sidebar").classList.remove("mobile-hide");
  $("app").querySelector(".chat").classList.remove("mobile-show");
};

/* MESSAGES */

function addMessage(m) {
  const div = document.createElement("div");

  div.className = "bubble " +
    (String(m.sender) === String(me.id) ? "out" : "in");

  const time = new Date(m.createdAt).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit"
  });

  div.innerHTML = escapeHtml(m.text) +
    `<small>${time} ${String(m.sender) === String(me.id) ? "✓✓" : ""}</small>`;

  $("messages").appendChild(div);
}

$("form").onsubmit = event => {
  event.preventDefault();

  const text = $("message").value.trim();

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

/* SOCKET CONNECTION */

function connect() {
  if (socket) socket.disconnect();

  socket = io({ auth: { token } });

  socket.on("message", message => {
    if (
      current &&
      (String(message.sender) === String(current._id) ||
       String(message.receiver) === String(current._id))
    ) {
      addMessage(message);
      scroll();
    }
  });

  socket.on("presence", presence => {
    const user = users.find(u => String(u._id) === String(presence.userId));

    if (user) {
      user.online = presence.online;
      renderUsers(users);

      if (current && String(current._id) === String(presence.userId)) {
        $("chatStatus").textContent = presence.online ? "online" : "offline";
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

function escapeHtml(value) {
  const div = document.createElement("div");
  div.textContent = String(value ?? "");
  return div.innerHTML;
}

/* EXTRA FEATURES */

function openFeaturePanel(id) {
  const panel = $(id);
  if (panel) panel.classList.remove("hidden");
}

function closeFeaturePanel(id) {
  const panel = $(id);
  if (panel) panel.classList.add("hidden");
}

/* PROFILE */

$("profileBtn").onclick = () => {
  if (me) {
    const username = displayName(me);

    $("profileName").textContent = username;
    $("profileEmail").textContent = me.email || "";
    $("myAvatar").textContent = username[0].toUpperCase();
    $("profileAvatar").textContent = username[0].toUpperCase();
    $("profileAbout").textContent = me.bio || "";
  }

  openFeaturePanel("profilePanel");
};

/* SETTINGS */

$("settingsBtn").onclick = () => openFeaturePanel("settingsPanel");

/* VOICE CONTROL */

$("voiceControlBtn")?.addEventListener("click", () => {
  openFeaturePanel("voiceControlPanel");
});

let voiceEnabled = false;
let recognition = null;

$("voiceToggleBtn")?.addEventListener("click", () => {
  voiceEnabled = !voiceEnabled;

  $("voiceToggleBtn").textContent = voiceEnabled
    ? "🔴 Turn Voice Control OFF"
    : "🎤 Turn Voice Control ON";

  $("voiceStatus").textContent = voiceEnabled
    ? "Voice Control is ON"
    : "Voice Control is OFF";
});

$("saveVoiceCommandBtn")?.addEventListener("click", () => {
  const command = $("voiceCommandInput").value.trim();

  if (!command) {
    alert("Please enter a voice command.");
    return;
  }

  sessionStorage.setItem("voice_command", command.toLowerCase());
  $("voiceStatus").textContent = "Command saved: " + command;
  alert("Voice command saved!");
});

$("startVoiceBtn")?.addEventListener("click", () => {
  if (!voiceEnabled) {
    alert("Please turn Voice Control ON first.");
    return;
  }

  if (!("webkitSpeechRecognition" in window) &&
      !("SpeechRecognition" in window)) {
    alert("Voice recognition is not supported in this browser.");
    return;
  }

  const SpeechRecognition =
    window.SpeechRecognition || window.webkitSpeechRecognition;

  recognition = new SpeechRecognition();
  recognition.lang = "en-IN";
  recognition.continuous = false;
  recognition.interimResults = false;

  recognition.onstart = () => {
    $("voiceStatus").textContent = "Listening...";
  };

  recognition.onresult = event => {
    const spoken = event.results[0][0].transcript.toLowerCase().trim();
    const saved = sessionStorage.getItem("voice_command") || "";

    if (saved && spoken.includes(saved)) {
      alert("Voice command detected!");
    } else {
      $("voiceStatus").textContent = "You said: " + spoken;
    }
  };

  recognition.onerror = () => {
    $("voiceStatus").textContent = "Microphone error. Try again.";
  };

  recognition.start();
});

/* STATUS */

$("statusBtn").onclick = () => openFeaturePanel("statusPanel");

$("entertainmentBtn").onclick = () =>
  openFeaturePanel("entertainmentPanel");

/* CLOSE PANELS */

document.querySelectorAll("[data-close]").forEach(button => {
  button.onclick = () => closeFeaturePanel(button.dataset.close);
});

/* ACCOUNT */

$("accountBtn")?.addEventListener("click", () => {
  openFeaturePanel("accountPanel");
});

/* EDIT PROFILE */

function openEditProfile() {
  $("profileNameInput").value = displayName(me);
  $("profileBioInput").value = me?.bio || "";
  openFeaturePanel("editProfilePanel");
}

$("editProfileBtn")?.addEventListener("click", openEditProfile);
$("accountEditProfileBtn")?.addEventListener("click", openEditProfile);

/* SAVE PROFILE */

$("saveProfileBtn")?.addEventListener("click", async () => {
  const username = $("profileNameInput").value.trim().toLowerCase();
  const bio = $("profileBioInput").value.trim();

  if (!/^[a-z0-9_]{3,20}$/.test(username)) {
    alert("Username must be 3-20 characters using letters, numbers or underscore.");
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
        ...authHeaders(),
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ username, bio })
    });

    const data = await response.json();

    if (!response.ok) {
      alert(data.error || "Profile update failed.");
      return;
    }

    me = data;
    sessionStorage.setItem("chat_user", JSON.stringify(me));

    $("profileName").textContent = displayName(me);
    $("profileEmail").textContent = me.email;
    $("profileAbout").textContent = me.bio;
    $("myAvatar").textContent = displayName(me)[0].toUpperCase();
    $("profileAvatar").textContent = displayName(me)[0].toUpperCase();

    closeFeaturePanel("editProfilePanel");
    alert("Profile saved successfully!");

  } catch {
    alert("Network error. Please try again.");
  }
});

/* CHANGE EMAIL */

$("changeEmailBtn")?.addEventListener("click", async () => {
  const newEmail = prompt("Enter your new email:");
  if (!newEmail) return;

  const email = newEmail.trim().toLowerCase();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    alert("Please enter a valid email.");
    return;
  }

  try {
    const response = await fetch("/api/profile/email", {
      method: "PUT",
      headers: {
        ...authHeaders(),
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ email })
    });

    const data = await response.json();

    if (!response.ok) {
      alert(data.error || "Email change failed.");
      return;
    }

    me = data;
    sessionStorage.setItem("chat_user", JSON.stringify(me));
    $("profileEmail").textContent = me.email;

    alert("Email changed successfully!");

  } catch {
    alert("Network error. Please try again.");
  }
});

/* CHANGE PASSWORD */

$("changePasswordBtn")?.addEventListener("click", async () => {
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
        ...authHeaders(),
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ currentPassword, newPassword })
    });

    const data = await response.json();

    if (!response.ok) {
      alert(data.error || "Password change failed.");
      return;
    }

    alert("Password changed successfully!");

  } catch {
    alert("Network error. Please try again.");
  }
});

/* STATUS PLACEHOLDER */

document.querySelector(".statusAdd")?.addEventListener("click", () => {
  alert("Status creation will be added next.");
});

/* ENTERTAINMENT PLACEHOLDER */

document.querySelectorAll(".entCard").forEach(card => {
  card.addEventListener("click", () => {
    alert("Entertainment section will be added next.");
  });
});

/* CHAT CALL BUTTON CHECK */

$("voiceCallBtn")?.addEventListener("click", () => {
  if (!current) {
    alert("Please select a contact first.");
    return;
  }

  alert("Voice calling setup is coming next!");
});

$("videoCallBtn")?.addEventListener("click", () => {
  if (!current) {
    alert("Please select a contact first.");
    return;
  }

  alert("Video calling setup is coming next!");
});
