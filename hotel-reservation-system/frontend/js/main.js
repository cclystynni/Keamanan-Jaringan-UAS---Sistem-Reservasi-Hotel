document.addEventListener("DOMContentLoaded", () => {
  auth.updateNavigation();
  loadRoomPreview();
});

async function loadRoomPreview() {
  const container = document.getElementById("roomPreview");
  if (!container) return;

  try {
    const response = await fetch(`${API_BASE_URL}/rooms?status=available`);
    const data = await response.json();

    if (data.success && data.data.length > 0) {
      container.innerHTML = data.data
        .slice(0, 3)
        .map(
          (room) => `
        <div class="col-md-4">
          <div class="card room-card">
            <div class="card-body">
              <h5 class="card-title">Room ${room.room_number}</h5>

              <p>
                <span class="badge bg-secondary">${room.room_type}</span>
                <span class="badge bg-info">${room.capacity} Guests</span>
              </p>

              <p>$${room.price_per_night}/night</p>

              <a href="pages/rooms.html" class="btn btn-primary">
                View Rooms
              </a>
            </div>
          </div>
        </div>
      `,
        )
        .join("");
    } else {
      container.innerHTML =
        '<div class="alert alert-warning">No rooms available</div>';
    }
  } catch (error) {
    console.error("Failed to load rooms:", error);

    container.innerHTML =
      '<div class="alert alert-danger">Failed to load rooms</div>';
  }
}

async function apiCall(url, options = {}) {
  const headers = auth.isAuthenticated()
    ? auth.getAuthHeaders()
    : { "Content-Type": "application/json" };

  try {
    const response = await fetch(`${API_BASE_URL}${url}`, {
      ...options,
      headers: { ...headers, ...options.headers },
    });

    const data = await response.json();

    if (response.status === 401) {
      alert("Session expired. Please login again.");
      auth.logout();
      return null;
    }

    if (response.status === 403) {
      alert("Access denied.");
      return null;
    }

    if (response.status === 429) {
      alert("Too many requests.");
      return null;
    }

    return data;
  } catch (error) {
    console.error(error);
    return null;
  }
}
