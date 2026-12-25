let token = localStorage.getItem("chat_token"),
me = JSON.parse(localStorage.getItem("chat_user") || "null");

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

/* PROFILE PHOTO DISPLAY */

function setAvatar(element, user) {
  if (!element) return;

  const photo = user?.avatarUrl;

  element.innerHTML = "";
  element.style.overflow = "hidden";

  if (photo) {
    const img = document.createElement("img");
    img.src = photo;
    img.alt = displayName(user);
    img.style.width = "100%";
    img.style.height = "100%";
    img.style.objectFit = "cover";
    img.style.borderRadius = "50%";
    element.appendChild(img);
  } else {
    element.textContent = displayName(user)[0].toUpperCase();
  }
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

  localStorage.setItem("chat_token", token);
  localStorage.setItem("chat_user", JSON.stringify(me));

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
      <div class="avatar"></div>
      <div class="uinfo">
        <b>${escapeHtml(displayName(u))}</b>
        <small>${u.online ? '<span class="dot"></span>online' : 'offline'}</small>
      </div>
    </div>
  `).join("");

  document.querySelectorAll("#users .user").forEach(element => {
    const user = list.find(u => String(u._id) === element.dataset.id);
    setAvatar(element.querySelector(".avatar"), user);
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
      $("searchResults").textContent =
        results.error || "Search failed";
      return;
    }

    if (!results.length) {
      $("searchResults").innerHTML = "<p>No users found.</p>";
      return;
    }

    $("searchResults").innerHTML = results.map(u => `
      <div class="user searchUser">
        <div class="avatar"></div>
        <div class="uinfo">
          <b>${escapeHtml(displayName(u))}</b>
          <small>${escapeHtml(u.email || "")}</small>
        </div>
        <button class="addContactBtn"
          data-id="${escapeHtml(String(u.id))}">
          Add
        </button>
      </div>
    `).join("");

    document.querySelectorAll("#searchResults .searchUser")
      .forEach((element, index) => {
        setAvatar(element.querySelector(".avatar"), results[index]);
      });

    document.querySelectorAll(".addContactBtn").forEach(button => {
      button.onclick = () =>
        sendContactRequest(button.dataset.id, button);
    });

  } catch (error) {
    console.error("Search error:", error);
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
  const container = $("requests");
  container.innerHTML = "Loading requests...";

  try {
    const response = await fetch("/api/contacts/requests", {
      headers: authHeaders()
    });

    if (!response.ok) {
      container.innerHTML = "Could not load requests.";
      return;
    }

    const requests = await response.json();

    if (!requests.length) {
      container.innerHTML = "<p>No Contact Requests</p>";
      return;
    }

    container.innerHTML = requests.map(r => `
      <div class="user request-row" style="display:flex;align-items:center;gap:10px;padding:12px;">
        <div class="uinfo" style="flex:1;">
          <b>${escapeHtml(r.sender.username || r.sender.name || "User")}</b>
        </div>

        <div style="display:flex;gap:8px;">
          <button class="acceptRequest" data-id="${escapeHtml(String(r.id))}">Accept</button>
          <button class="rejectRequest" data-id="${escapeHtml(String(r.id))}">Reject</button>
        </div>
      </div>
    `).join("");

    container.querySelectorAll(".acceptRequest").forEach(button => {
      button.onclick = () => updateRequest(button.dataset.id, "accept");
    });

    container.querySelectorAll(".rejectRequest").forEach(button => {
      button.onclick = () => updateRequest(button.dataset.id, "reject");
    });

  } catch {
    container.innerHTML = "Network error loading requests.";
  }
}

/* ACCEPT / REJECT REQUEST */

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
setAvatar($("chatAvatar"), current);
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

function getUserId(user) {
  if (!user) return "";
  if (typeof user === "object") {
    return String(user._id || user.id || "");
  }
  return String(user);
}

function addMessage(m) {
  const div = document.createElement("div");

  const senderId = getUserId(m.sender || m.senderId);
  const myId = getUserId(me?._id || me?.id);

  const isOutgoing = senderId === myId;

  div.className = "bubble " + (isOutgoing ? "out" : "in");

  const time = new Date(m.createdAt || Date.now()).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit"
  });

  const messageText = document.createElement("span");
  messageText.className = "messageText";
  messageText.textContent = m.text || "";

  const messageTime = document.createElement("small");
  messageTime.className = "messageTime";
  messageTime.textContent = time + (isOutgoing ? " ✓✓" : "");

  div.appendChild(messageText);
  div.appendChild(messageTime);

  $("messages").appendChild(div);
}

/* SOCKET CONNECTION */

function connect() {
  if (socket) socket.disconnect();

  socket = io({ auth: { token } });
  
  setupCallEvents();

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

    setAvatar($("myAvatar"), me);
    setAvatar($("profileAvatar"), me);

    $("profileAbout").textContent = me.bio || "";
  }

  openFeaturePanel("profilePanel");
};

/* PROFILE PHOTO UPLOAD */

$("selectProfilePhotoBtn")?.addEventListener("click", () => {
  $("profilePhotoInput").click();
});

$("profilePhotoInput")?.addEventListener("change", async () => {
  const input = $("profilePhotoInput");
  const file = input.files[0];

  if (!file) return;

  const allowedTypes = [
    "image/jpeg",
    "image/png",
    "image/webp"
  ];

  if (!allowedTypes.includes(file.type)) {
    alert("Please select JPG, PNG or WEBP image.");
    input.value = "";
    return;
  }

  const button = $("selectProfilePhotoBtn");
  button.disabled = true;
  button.textContent = "Uploading...";

  try {
    const formData = new FormData();
    formData.append("photo", file);

    const response = await fetch("/api/profile/photo", {
      method: "POST",
      headers: authHeaders(),
      body: formData
    });

    const data = await response.json();

    if (!response.ok) {
      alert(data.error || "Photo upload failed.");
      return;
    }

    me = data.user;

    localStorage.setItem("chat_user", JSON.stringify(me));

    setAvatar($("myAvatar"), me);
    setAvatar($("profileAvatar"), me);

    await loadUsers();

    alert("Profile photo updated successfully!");

  } catch (error) {
    console.error("Photo upload error:", error);
    alert("Network error. Please try again.");
  } finally {
    button.disabled = false;
    button.textContent = "📷 Change Profile Photo";
    input.value = "";
  }
});

/* SETTINGS */

$("settingsBtn").onclick = () => openFeaturePanel("settingsPanel");


/* CONTACT REQUESTS PAGE */

const contactRequestsBtn = $("contactRequestsBtn");
const contactRequestsPanel = $("contactRequests");
const backFromRequests = $("backFromRequests");

const sidebar = document.querySelector(".sidebar");
const chatArea = document.querySelector(".chat");

if (contactRequestsBtn && contactRequestsPanel) {

  contactRequestsPanel.classList.add("hidden");

  contactRequestsBtn.onclick = async () => {
    $("users").classList.add("hidden");
    $("search").parentElement.classList.add("hidden");
    $("searchResults").classList.add("hidden");

    contactRequestsPanel.classList.remove("hidden");
    chatArea.classList.add("hidden");

    await loadRequests();
  };

  backFromRequests.onclick = () => {
    contactRequestsPanel.classList.add("hidden");

    $("users").classList.remove("hidden");
    $("search").parentElement.classList.remove("hidden");
    $("searchResults").classList.remove("hidden");

    chatArea.classList.remove("hidden");
  };
}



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


/* REAL VOICE AND VIDEO CALL SYSTEM */

let activeCallId = null;
let activeCallType = null;
let localStream = null;
let peerConnection = null;
let pendingCandidates = [];

const rtcConfig = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" }
  ]
};

/* CALL SCREEN */

function createCallScreen() {
  let screen = $("callScreen");

  if (screen) return screen;

  screen = document.createElement("div");
  screen.id = "callScreen";

  screen.style.cssText = `
    position:fixed;
    inset:0;
    z-index:99999;
    background:#111827;
    color:white;
    display:flex;
    flex-direction:column;
    align-items:center;
    justify-content:center;
    padding:20px;
    gap:15px;
  `;

  screen.innerHTML = `
    <h2 id="callTitle">ChatApp Call</h2>
    <p id="callStatus">Connecting...</p>

    <video id="remoteVideo"
      autoplay playsinline
      style="width:100%;max-width:500px;max-height:45vh;background:#000;border-radius:15px">
    </video>

    <video id="localVideo"
      autoplay muted playsinline
      style="width:130px;height:170px;object-fit:cover;background:#333;border-radius:12px">
    </video>

    <audio id="remoteAudio" autoplay></audio>

    <div id="incomingButtons" style="display:none;gap:15px">
      <button id="acceptCallBtn">Accept</button>
      <button id="rejectCallBtn">Reject</button>
    </div>

    <button id="endCallBtn"
      style="background:#dc2626;color:white;padding:14px 30px;border:0;border-radius:30px">
      End Call
    </button>
  `;

  document.body.appendChild(screen);

  $("endCallBtn").onclick = () => {
    if (socket && activeCallId) {
      socket.emit("call:end", { callId: activeCallId });
    }
    cleanupCall();
  };

  return screen;
}

/* START MEDIA */

async function startMedia(type) {
  localStream = await navigator.mediaDevices.getUserMedia({
    audio: true,
    video: type === "video"
  });

  const localVideo = $("localVideo");

  if (localVideo) {
    localVideo.srcObject = localStream;
    localVideo.style.display = type === "video" ? "block" : "none";
  }
}

/* CREATE CONNECTION */

async function createPeerConnection() {
  peerConnection = new RTCPeerConnection(rtcConfig);

  localStream.getTracks().forEach(track => {
    peerConnection.addTrack(track, localStream);
  });

  peerConnection.ontrack = event => {
    const stream = event.streams[0];

    if (activeCallType === "video") {
      $("remoteVideo").srcObject = stream;
    } else {
      $("remoteAudio").srcObject = stream;
    }
  };

  peerConnection.onicecandidate = event => {
    if (event.candidate && activeCallId && socket) {
      socket.emit("call:ice", {
        callId: activeCallId,
        candidate: event.candidate
      });
    }
  };

  peerConnection.onconnectionstatechange = () => {
    if (!peerConnection) return;

    const state = peerConnection.connectionState;

    if (state === "connected") {
      $("callStatus").textContent = "Connected";
    }

    if (state === "failed" || state === "disconnected") {
      $("callStatus").textContent = "Connection interrupted";
    }
  };
}

/* PROCESS WAITING ICE */

async function processPendingCandidates() {
  if (!peerConnection || !peerConnection.remoteDescription) return;

  for (const candidate of pendingCandidates) {
    try {
      await peerConnection.addIceCandidate(
        new RTCIceCandidate(candidate)
      );
    } catch (error) {
      console.error("ICE error:", error);
    }
  }

  pendingCandidates = [];
}

/* CLEANUP */

function cleanupCall() {
  if (peerConnection) {
    peerConnection.close();
    peerConnection = null;
  }

  if (localStream) {
    localStream.getTracks().forEach(track => track.stop());
    localStream = null;
  }

  const screen = $("callScreen");

  if (screen) screen.remove();

  activeCallId = null;
  activeCallType = null;
  pendingCandidates = [];
}

/* MAKE CALL */

async function makeCall(type) {
  if (!current) {
    alert("Please select a contact first.");
    return;
  }

  if (!socket || !socket.connected) {
    alert("Chat connection is not ready.");
    return;
  }

  if (!navigator.mediaDevices?.getUserMedia) {
    alert("Camera and microphone are not supported here.");
    return;
  }

  try {
    activeCallType = type;

    createCallScreen();

    $("callTitle").textContent =
      type === "video" ? "Video Calling" : "Voice Calling";

    $("callStatus").textContent = "Calling...";

    await startMedia(type);

    socket.emit("call:request", {
      receiverId: current._id,
      type
    });

  } catch (error) {
    console.error("Call start error:", error);
    cleanupCall();
    alert("Camera or microphone permission is required.");
  }
}

/* INCOMING CALL */

function showIncomingCall(data) {
  if (activeCallId) {
    socket.emit("call:reject", { callId: data.callId });
    return;
  }

  activeCallId = data.callId;
  activeCallType = data.type;

  createCallScreen();

  $("callTitle").textContent = "Incoming " +
    (data.type === "video" ? "Video Call" : "Voice Call");

  $("callStatus").textContent = "Incoming call...";

  $("incomingButtons").style.display = "flex";
  $("endCallBtn").style.display = "none";

  $("acceptCallBtn").onclick = async () => {
    $("incomingButtons").style.display = "none";
    $("endCallBtn").style.display = "block";

    try {
      await startMedia(activeCallType);
      await createPeerConnection();

      socket.emit("call:accept", {
        callId: activeCallId
      });

      $("callStatus").textContent = "Connecting...";

    } catch (error) {
      console.error("Accept call error:", error);

      socket.emit("call:reject", {
        callId: activeCallId
      });

      cleanupCall();
      alert("Camera or microphone permission is required.");
    }
  };

  $("rejectCallBtn").onclick = () => {
    socket.emit("call:reject", {
      callId: activeCallId
    });

    cleanupCall();
  };
}

/* CALL BUTTONS */

$("voiceCallBtn")?.addEventListener("click", () => {
  makeCall("audio");
});

$("videoCallBtn")?.addEventListener("click", () => {
  makeCall("video");
});

/* SOCKET CALL EVENTS */

function setupCallEvents() {

  socket.on("call:incoming", data => {
    showIncomingCall(data);
  });

  socket.on("call:outgoing", data => {
    activeCallId = data.callId;
    $("callStatus").textContent = "Ringing...";
  });

  socket.on("call:accepted", async data => {
    if (data.callId !== activeCallId) return;

    try {
      await createPeerConnection();

      const offer = await peerConnection.createOffer();

      await peerConnection.setLocalDescription(offer);

      socket.emit("call:offer", {
        callId: activeCallId,
        offer: peerConnection.localDescription
      });

      $("callStatus").textContent = "Connecting...";

    } catch (error) {
      console.error("Offer error:", error);
      cleanupCall();
    }
  });

  socket.on("call:offer", async data => {
    if (data.callId !== activeCallId || !peerConnection) return;

    try {
      await peerConnection.setRemoteDescription(
        new RTCSessionDescription(data.offer)
      );

      await processPendingCandidates();

      const answer = await peerConnection.createAnswer();

      await peerConnection.setLocalDescription(answer);

      socket.emit("call:answer", {
        callId: activeCallId,
        answer: peerConnection.localDescription
      });

    } catch (error) {
      console.error("Offer handling error:", error);
    }
  });

  socket.on("call:answer", async data => {
    if (data.callId !== activeCallId || !peerConnection) return;

    try {
      await peerConnection.setRemoteDescription(
        new RTCSessionDescription(data.answer)
      );

      await processPendingCandidates();

    } catch (error) {
      console.error("Answer error:", error);
    }
  });

  socket.on("call:ice", async data => {
    if (data.callId !== activeCallId || !peerConnection) return;

    try {
      if (peerConnection.remoteDescription) {
        await peerConnection.addIceCandidate(
          new RTCIceCandidate(data.candidate)
        );
      } else {
        pendingCandidates.push(data.candidate);
      }
    } catch (error) {
      console.error("ICE candidate error:", error);
    }
  });

  socket.on("call:rejected", () => {
    alert("Call rejected.");
    cleanupCall();
  });

  socket.on("call:ended", () => {
    cleanupCall();
  });

  socket.on("call:error", data => {
    alert(data.message || "Call failed.");
    cleanupCall();
  });
}

