# GMC Network Router

> A Native Windows Global Media Controls (GMC) Network Router Desktop Widget.

GMC Network Router is an elegant, premium desktop widget built on Electron that dynamically discovers and controls Google Cast devices (Chromecast, Nest Hubs, Google Home speakers, and Cast Groups) on your local area network. It intercepts local media states and provides real-time playback control, track progress tracking, dynamic theme color extraction, and a dedicated multi-room speaker mixer.

---

## Key Features

- 🖥️ **Desktop-Pinned Widget / Overlay Mode**: Place the player seamlessly on your desktop (behind other windows) or set it to "Always on Top" mode to keep controls handy.
- 🔍 **Zero-Configuration Dynamic mDNS Discovery**: Automatically scans local network subnets using local multicast DNS (`multicast-dns`) to detect Google Cast devices—no static IP configuration needed.
- 🎛️ **Intelligent Group Topology Collapsing**: When casting to a Google Cast Group, GMC Network Router automatically groups and collapses individual active member speakers under a single group control card to prevent UI clutter.
- 🎚️ **Multi-Room Volume Mixer**: Expand the speaker panel to control individual speaker volumes and mute states of members within a Cast Group in real time.
- 🎨 **Dynamic Theme Color Extraction**: Smoothly extracts dominant colors from the current album cover artwork and applies them dynamically to the widget's gradients and accent details.
- 🏃‍♂️ **Smart Auto-Hiding**: Automatically minimizes itself to the system tray when casting streams become idle, and restores itself as soon as active streams resume.
- 🔄 **Windows Logon Integration**: Easily toggle startup launch settings to run GMC Network Router automatically on Windows boot.

---

## Architecture & Project Structure

The project consists of a streamlined Electron frontend and backend structure:

- **`main.js`**: Orchestrates application window lifecycles, configuration states, image caching for album art, tray icons, and IPC communication between casting and UI layers.
- **`dns-sd.js`**: Listens to mDNS queries and answers, parsing `_googlecast._tcp` PTR, SRV, TXT, and A/AAAA records to resolve local devices dynamically.
- **`cast-client.js`**: Core connection client using `castv2`. Handles socket protocol connections, receiver status updates, media channel connections, and Google Cast Multizone group status.
- **`preload.js`**: Exposes secure API bridges (`windowManager`, `cast`) to the frontend.
- **`renderer.js`**: Directs layout logic, text marquee animations, HTML templates, volume throttling, and canvas-based dominant color extraction.
- **`index.html` & `index.css`**: Defines layout structures and styles including glassmorphism, responsive animations, and dark/light accents.

---

## Getting Started

### Prerequisites

- [Node.js](https://nodejs.org) (v18 or higher recommended)
- A Windows host environment (designed for Windows native integration, though core parts are cross-platform compatible)

### Installation

1. Clone this repository to your local machine:
   ```bash
   git clone https://github.com/Pranav-Nexus/gmc-network-router.git
   cd gmc-network-router
   ```

2. Install development and runtime dependencies:
   ```bash
   npm install
   ```

3. Run the application:
   ```bash
   npm start
   ```

---

## Configuration & Environment Variables

Create a `.env` file based on the provided `.env.example` file to configure custom behaviors:

```env
# Default port for Chromecast connections (defaults to 8009)
DEFAULT_CAST_PORT=8009

# Toggle debug logging (true/false)
DEBUG_LOGGING=false
```

---

## Running Offline Unit Tests

GMC Network Router includes unit tests simulating dynamic group collapsing topology logic and playback timeline progress interpolation:

```bash
node scratch/verify-cast.js
```

---

## License

This project is licensed under the MIT License. See the `LICENSE` file for details.

---

Built by **[Pranav H](https://pranav-nexus.github.io/)** — [Portfolio](https://pranav-nexus.github.io/)
