
const loginPanel = document.getElementById("loginPanel");
const dashboard = document.getElementById("dashboard");
const loginForm = document.getElementById("loginForm");
const loginError = document.getElementById("loginError");

const tokenKey = "chat_admin_token";
let adminToken = sessionStorage.getItem(tokenKey);
let currentPage = 1;
let totalPages = 1;

function showDashboard() {
  loginPanel.classList.add("hidden");
  dashboard.classList.remove("hidden");
  loadDashboard();
}

function showLogin() {
  dashboard.classList.add("hidden");
  loginPanel.classList.remove("hidden");
}

async function apiRequest(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      ...(options.headers || {}),
      Authorization: "Bearer " + adminToken
    }
  });

  const data = await response.json().catch(() => ({}));

  if (response.status === 401 || response.status === 403) {
    sessionStorage.removeItem(tokenKey);
    adminToken = null;
    showLogin();
    throw new Error("Session expired. Please login again.");
  }

  if (!response.ok) {
    throw new Error(data.error || data.message || "Request failed");
  }

  return data;
}

loginForm.addEventListener("submit", async function (event) {
  event.preventDefault();
  loginError.textContent = "";

  const username = document.getElementById("adminUsername").value.trim();
  const password = document.getElementById("adminPassword").value;

  try {
    const response = await fetch("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password })
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok || !data.token) {
      throw new Error(data.error || data.message || "Invalid admin username or password");
    }

    adminToken = data.token;
    sessionStorage.setItem(tokenKey, adminToken);
    document.getElementById("adminPassword").value = "";

    showDashboard();
  } catch (error) {
    loginError.textContent = error.message;
  }
});

async function loadDashboard() {
  try {
    document.getElementById("userMessage").textContent = "Loading users...";

    const stats = await apiRequest("/api/admin/stats");

    document.getElementById("totalUsers").textContent = stats.totalUsers ?? 0;
    document.getElementById("onlineUsers").textContent = stats.onlineUsers ?? 0;
    document.getElementById("newToday").textContent = stats.newToday ?? 0;

    await loadUsers(currentPage);
  } catch (error) {
    document.getElementById("userMessage").textContent = error.message;
  }
}

async function deleteUser(user) {
  const email = user.email || "this account";

  const confirmed = confirm(
    "Are you sure you want to permanently delete " + email +
    "?\n\nThis will also delete this user's messages and contact requests. This cannot be undone."
  );

  if (!confirmed) return;

  try {
    await apiRequest("/api/admin/users/" + encodeURIComponent(user._id), {
      method: "DELETE"
    });

    alert("User account deleted successfully.");

    await loadDashboard();
  } catch (error) {
    alert("Delete failed: " + error.message);
  }
}

async function loadUsers(page) {
  const message = document.getElementById("userMessage");
  const table = document.getElementById("usersTable");

  message.textContent = "Loading users...";
  table.innerHTML = "";

  try {
    const data = await apiRequest("/api/admin/users?page=" + page);

    currentPage = data.page || page;
    totalPages = data.pages || 1;

    const users = data.users || [];

    if (users.length === 0) {
      message.textContent = "No registered users found.";
    } else {
      message.textContent =
        "Total registered users: " + (data.total ?? users.length);

      users.forEach(function (user) {
        const tr = document.createElement("tr");

        const username = document.createElement("td");
        username.textContent = user.username || "—";

        const email = document.createElement("td");
        email.textContent = user.email || "—";

        const status = document.createElement("td");
        status.textContent = user.online ? "Online" : "Offline";

        const signup = document.createElement("td");
        signup.textContent = user.createdAt
          ? new Date(user.createdAt).toLocaleDateString()
          : "—";

        const action = document.createElement("td");
        const deleteBtn = document.createElement("button");

        deleteBtn.textContent = "Delete Account";
        deleteBtn.style.background = "#dc3545";
        deleteBtn.addEventListener("click", function () {
          deleteUser(user);
        });

        action.appendChild(deleteBtn);
        tr.append(username, email, status, signup, action);
        table.appendChild(tr);
      });
    }

    document.getElementById("pageInfo").textContent =
      "Page " + currentPage + " of " + totalPages;

    document.getElementById("previousBtn").disabled = currentPage <= 1;
    document.getElementById("nextBtn").disabled = currentPage >= totalPages;

  } catch (error) {
    message.textContent = error.message;
  }
}

document.getElementById("refreshBtn").addEventListener("click", loadDashboard);

document.getElementById("logoutBtn").addEventListener("click", function () {
  sessionStorage.removeItem(tokenKey);
  adminToken = null;
  currentPage = 1;
  showLogin();
});

document.getElementById("previousBtn").addEventListener("click", function () {
  if (currentPage > 1) loadUsers(currentPage - 1);
});

document.getElementById("nextBtn").addEventListener("click", function () {
  if (currentPage < totalPages) loadUsers(currentPage + 1);
});

if (adminToken) {
  showDashboard();
} else {
  showLogin();
}
