const API_BASE_URL = "http://localhost:9080/api";

class AuthManager {
  constructor() {
    this.token = localStorage.getItem("accessToken");
    this.user = JSON.parse(localStorage.getItem("user") || "null");
  }

  isAuthenticated() {
    return !!this.token;
  }

  getRole() {
    return this.user?.role || null;
  }

  hasRole(...roles) {
    return roles.includes(this.getRole());
  }

  async login(username, password) {
    const response = await fetch(`${API_BASE_URL}/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ username, password }),
    });

    const data = await response.json();

    if (data.success) {
      this.token = data.data.tokens.accessToken;
      this.user = data.data.user;

      localStorage.setItem("accessToken", this.token);
      localStorage.setItem("user", JSON.stringify(this.user));
    }

    return data;
  }

  async register(username, email, password) {
    const response = await fetch(`${API_BASE_URL}/auth/register`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        username,
        email,
        password,
      }),
    });

    return response.json();
  }

  logout() {
    localStorage.removeItem("accessToken");
    localStorage.removeItem("user");

    this.token = null;
    this.user = null;

    window.location.href = "../index.html";
  }

  getAuthHeaders() {
    return {
      Authorization: `Bearer ${this.token}`,
      "Content-Type": "application/json",
    };
  }

  updateNavigation() {
    const navMenu = document.getElementById("navMenu");
    const authMenu = document.getElementById("authMenu");

    if (!navMenu || !authMenu) return;

    navMenu.innerHTML = "";
    authMenu.innerHTML = "";

    if (this.isAuthenticated()) {
      if (this.hasRole("admin", "receptionist")) {
        navMenu.innerHTML += `
          <li class="nav-item">
            <a class="nav-link" href="dashboard.html">
              <i class="bi bi-speedometer2"></i> Dashboard
            </a>
          </li>

          <li class="nav-item">
            <a class="nav-link" href="rooms.html">
              <i class="bi bi-building"></i> Rooms
            </a>
          </li>

          <li class="nav-item">
            <a class="nav-link" href="reservations.html">
              <i class="bi bi-calendar-check"></i> Reservations
            </a>
          </li>
        `;
      }

      if (this.hasRole("customer")) {
        navMenu.innerHTML += `
          <li class="nav-item">
            <a class="nav-link" href="rooms.html">
              <i class="bi bi-building"></i> Rooms
            </a>
          </li>

          <li class="nav-item">
            <a class="nav-link" href="my-reservations.html">
              <i class="bi bi-calendar-check"></i> My Reservations
            </a>
          </li>
        `;
      }

      authMenu.innerHTML = `
        <li class="nav-item dropdown">
          <a class="nav-link dropdown-toggle" href="#" data-bs-toggle="dropdown">
            <i class="bi bi-person-circle"></i>
            ${this.user.username}
            <span class="badge bg-${
              this.getRole() === "admin"
                ? "danger"
                : this.getRole() === "receptionist"
                  ? "warning"
                  : "info"
            }">
              ${this.getRole()}
            </span>
          </a>

          <ul class="dropdown-menu">
            <li>
              <a class="dropdown-item" href="profile.html">
                Profile
              </a>
            </li>

            <li><hr class="dropdown-divider"></li>

            <li>
              <a class="dropdown-item" href="#" onclick="auth.logout()">
                Logout
              </a>
            </li>
          </ul>
        </li>
      `;
    } else {
      authMenu.innerHTML = `
        <li class="nav-item">
          <a class="nav-link" href="pages/login.html">
            Login
          </a>
        </li>

        <li class="nav-item">
          <a class="nav-link" href="pages/register.html">
            Register
          </a>
        </li>
      `;
    }
  }
}

const auth = new AuthManager();
