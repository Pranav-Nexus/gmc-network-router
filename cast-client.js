const { Client } = require('castv2');
const EventEmitter = require('events');

class CastDeviceConnection extends EventEmitter {
  constructor(device) {
    super();
    this.id = device.id;
    this.friendlyName = device.friendlyName;
    this.model = device.model;
    this.ip = device.ip;
    this.port = device.port || 8009;

    this.client = null;
    this.connection = null;
    this.heartbeat = null;
    this.receiver = null;
    this.media = null;
    this.multizone = null;
    this.mediaConnection = null;

    this.pingInterval = null;
    this.currentTransportId = null;
    this.mediaSessionId = null;
    this.connected = false;

    this.state = {
      id: this.id,
      friendlyName: this.friendlyName,
      model: this.model,
      ip: this.ip,
      active: false,
      appName: '',
      volume: { level: 1.0, muted: false },
      media: {
        title: '',
        artist: '',
        album: '',
        duration: 0,
        currentTime: 0,
        playbackRate: 0,
        playerState: 'IDLE',
        isPlaying: false,
        updatedAt: 0,
        imageUrl: ''
      },
      members: [] // Array of { id, name, volume, muted } for groups
    };

    this.connect();
  }

  connect() {
    this.client = new Client();
    console.log(`[CastConnection] Attempting connection to "${this.friendlyName}" at ${this.ip}:${this.port}...`);

    this.client.connect({ host: this.ip, port: this.port }, () => {
      this.connected = true;
      console.log(`[CastConnection] Successfully connected to "${this.friendlyName}" (${this.ip})`);

      // 1. Establish core namespaces
      this.connection = this.client.createChannel('sender-0', 'receiver-0', 'urn:x-cast:com.google.cast.tp.connection', 'JSON');
      this.heartbeat = this.client.createChannel('sender-0', 'receiver-0', 'urn:x-cast:com.google.cast.tp.heartbeat', 'JSON');
      this.receiver = this.client.createChannel('sender-0', 'receiver-0', 'urn:x-cast:com.google.cast.receiver', 'JSON');

      // 2. CONNECT packet handshake
      this.connection.send({ type: 'CONNECT' });

      // 3. Heartbeat PING/PONG setup
      this.pingInterval = setInterval(() => {
        if (this.connected) {
          this.heartbeat.send({ type: 'PING' });
        }
      }, 5000);

      this.heartbeat.on('message', (data) => {
        // Heartbeat response handled by castv2 underlying layer, keeping socket alive.
      });

      // 4. Listen for general status events (volume, active app)
      this.receiver.on('message', (data) => {
        if (data.type === 'RECEIVER_STATUS') {
          this.handleReceiverStatus(data.status);
        }
      });

      // 5. Query initial status
      this.receiver.send({ type: 'GET_STATUS', requestId: 1 });

      // 6. If it's a Cast Group, hook into multizone API
      if (this.model === 'Google Cast Group') {
        this.setupMultizone();
      }

      this.emit('connect');
    });

    this.client.on('error', (err) => {
      console.error(`[CastConnection] Connection error for "${this.friendlyName}":`, err.stack || err.message);
      this.handleDisconnect(err);
    });

    this.client.on('close', () => {
      console.log(`[CastConnection] Socket connection closed for "${this.friendlyName}"`);
      this.handleDisconnect();
    });
  }

  handleReceiverStatus(status) {
    if (!status) return;
    console.log(`[CastConnection] Received Receiver Status for "${this.friendlyName}":`, JSON.stringify(status));

    if (status.volume) {
      this.state.volume = {
        level: status.volume.level,
        muted: status.volume.muted
      };
    }

    const app = status.applications && status.applications[0];
    if (app && app.namespaces && app.namespaces.some(n => n.name === 'urn:x-cast:com.google.cast.media')) {
      this.state.active = true;
      this.state.appName = app.displayName;

      if (this.currentTransportId !== app.transportId) {
        this.currentTransportId = app.transportId;
        this.connectToMedia(app.transportId);
      }
    } else {
      this.state.active = false;
      this.state.appName = '';
      this.currentTransportId = null;
      this.mediaSessionId = null;
      this.closeMediaChannel();
    }

    this.emit('update', this.state);
  }

  connectToMedia(transportId) {
    this.closeMediaChannel();

    // Connect sender-0 to application transport ID
    this.mediaConnection = this.client.createChannel('sender-0', transportId, 'urn:x-cast:com.google.cast.tp.connection', 'JSON');
    this.mediaConnection.send({ type: 'CONNECT' });

    // Open media status channel
    this.media = this.client.createChannel('sender-0', transportId, 'urn:x-cast:com.google.cast.media', 'JSON');

    this.media.on('message', (data) => {
      if (data.type === 'MEDIA_STATUS') {
        const mediaStatus = data.status && data.status[0];
        this.handleMediaStatus(mediaStatus);
      }
    });

    // Request initial media status
    this.media.send({ type: 'GET_STATUS', requestId: 2 });
  }

  handleMediaStatus(status) {
    if (!status) {
      console.log(`[CastConnection] Received empty Media Status for "${this.friendlyName}"`);
      this.state.media = {
        title: '',
        artist: '',
        album: '',
        duration: 0,
        currentTime: 0,
        playbackRate: 0,
        playerState: 'IDLE',
        isPlaying: false,
        updatedAt: 0,
        imageUrl: ''
      };
      this.emit('update', this.state);
      return;
    }

    this.mediaSessionId = status.mediaSessionId;
    console.log(`[CastConnection] Received Media Status for "${this.friendlyName}":`, JSON.stringify(status));

    // Update playback parameters
    if (status.currentTime !== undefined) {
      this.state.media.currentTime = status.currentTime;
    }
    if (status.playbackRate !== undefined) {
      this.state.media.playbackRate = status.playbackRate;
    }
    if (status.playerState !== undefined) {
      this.state.media.playerState = status.playerState;
      this.state.media.isPlaying = (status.playerState === 'PLAYING' || status.playerState === 'BUFFERING');
    }
    this.state.media.updatedAt = Date.now();

    // Only overwrite metadata properties if they are explicitly present in status.media
    if (status.media) {
      if (status.media.duration !== undefined) {
        this.state.media.duration = status.media.duration;
      }
      
      const metadata = status.media.metadata;
      if (metadata) {
        this.state.media.title = metadata.title || '';
        this.state.media.artist = metadata.artist || metadata.subtitle || '';
        this.state.media.album = metadata.albumName || '';
        if (metadata.images && metadata.images[0]) {
          this.state.media.imageUrl = metadata.images[0].url;
        } else {
          this.state.media.imageUrl = '';
        }
      }
    }

    // Fallback for app mirroring or generic inputs
    if (!this.state.media.title && this.state.appName) {
      this.state.media.title = this.state.appName;
      this.state.media.artist = 'Generic Cast Session';
    }

    this.emit('update', this.state);
  }

  setupMultizone() {
    this.multizone = this.client.createChannel('sender-0', 'receiver-0', 'urn:x-cast:com.google.cast.multizone', 'JSON');

    this.multizone.on('message', (data) => {
      if (data.type === 'MULTIZONE_STATUS') {
        this.handleMultizoneStatus(data.status);
      } else if (data.type === 'DEVICE_ADDED' || data.type === 'DEVICE_UPDATED') {
        this.handleMultizoneDeviceUpdate(data.device);
      } else if (data.type === 'DEVICE_REMOVED') {
        this.handleMultizoneDeviceRemove(data.deviceId);
      }
    });

    // Request active group topology
    this.multizone.send({ type: 'GET_STATUS', requestId: 3 });
  }

  handleMultizoneStatus(status) {
    if (status && status.devices) {
      this.state.members = status.devices.map(d => ({
        id: d.deviceId,
        name: d.name,
        volume: d.volume ? d.volume.level : 1.0,
        muted: d.volume ? d.volume.muted : false
      }));
      this.emit('update', this.state);
    }
  }

  handleMultizoneDeviceUpdate(device) {
    const existingIdx = this.state.members.findIndex(m => m.id === device.deviceId);
    const member = {
      id: device.deviceId,
      name: device.name,
      volume: device.volume ? device.volume.level : 1.0,
      muted: device.volume ? device.volume.muted : false
    };

    if (existingIdx !== -1) {
      this.state.members[existingIdx] = member;
    } else {
      this.state.members.push(member);
    }
    this.emit('update', this.state);
  }

  handleMultizoneDeviceRemove(deviceId) {
    this.state.members = this.state.members.filter(m => m.id !== deviceId);
    this.emit('update', this.state);
  }

  play() {
    if (this.media && this.currentTransportId && this.mediaSessionId) {
      this.media.send({ type: 'PLAY', mediaSessionId: this.mediaSessionId, requestId: 10 });
    }
  }

  pause() {
    if (this.media && this.currentTransportId && this.mediaSessionId) {
      this.media.send({ type: 'PAUSE', mediaSessionId: this.mediaSessionId, requestId: 11 });
    }
  }

  seek(seconds) {
    if (this.media && this.currentTransportId && this.mediaSessionId) {
      this.media.send({ type: 'SEEK', mediaSessionId: this.mediaSessionId, currentTime: seconds, requestId: 12 });
    }
  }

  queueNext() {
    if (this.media && this.currentTransportId && this.mediaSessionId) {
      this.media.send({ type: 'QUEUE_UPDATE', mediaSessionId: this.mediaSessionId, jump: 1, requestId: 14 });
    }
  }

  queuePrev() {
    if (this.media && this.currentTransportId && this.mediaSessionId) {
      this.media.send({ type: 'QUEUE_UPDATE', mediaSessionId: this.mediaSessionId, jump: -1, requestId: 15 });
    }
  }

  setVolume(level) {
    if (this.receiver) {
      this.receiver.send({
        type: 'SET_VOLUME',
        volume: { level },
        requestId: 13
      });
    }
  }

  closeMediaChannel() {
    if (this.mediaConnection) {
      this.mediaConnection.send({ type: 'DISCONNECT' });
      this.mediaConnection.close();
      this.mediaConnection = null;
    }
    if (this.media) {
      this.media.close();
      this.media = null;
    }
  }

  handleDisconnect(err) {
    if (!this.connected) return;
    this.connected = false;
    
    this.closeMediaChannel();
    if (this.multizone) {
      this.multizone.close();
      this.multizone = null;
    }
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
      this.pingInterval = null;
    }
    if (this.client) {
      try {
        this.client.close();
      } catch (closeErr) {
        console.warn(`[CastConnection] Non-critical error closing client connection for "${this.friendlyName}":`, closeErr.message);
      }
      this.client = null;
    }

    this.emit('disconnect', err);
  }

  disconnect() {
    this.handleDisconnect();
  }
}

class CastClientManager extends EventEmitter {
  constructor(discoveryEngine) {
    super();
    this.discovery = discoveryEngine;
    this.connections = new Map(); // id -> CastDeviceConnection
    this.registry = new Map(); // id -> Device State

    this.discovery.on('device-up', (dev) => this.handleDeviceUp(dev));
    this.discovery.on('device-update', (dev) => this.handleDeviceUpdate(dev));
    this.discovery.on('device-down', (dev) => this.handleDeviceDown(dev));
  }

  start() {
    this.discovery.start();
  }

  stop() {
    this.discovery.stop();
    for (const [id, conn] of this.connections.entries()) {
      conn.disconnect();
    }
    this.connections.clear();
    this.registry.clear();
  }

  handleDeviceUp(dev) {
    if (this.connections.has(dev.id)) return;

    console.log(`[CastManager] Device appeared on network: Name="${dev.friendlyName}", Model="${dev.model}", IP=${dev.ip}, ID=${dev.id}`);
    const conn = new CastDeviceConnection(dev);

    conn.on('update', (state) => {
      this.registry.set(dev.id, state);
      this.emitRegistryUpdate();
    });

    conn.on('disconnect', (err) => {
      this.connections.delete(dev.id);
      this.registry.delete(dev.id);
      this.emitRegistryUpdate();
      
      // If error (e.g. timeout), let discovery know so it can query
      if (err) {
        this.discovery.removeDevice(dev.id);
      }
    });

    this.connections.set(dev.id, conn);
  }

  handleDeviceUpdate(dev) {
    // If IP changed or other updates occur, update the connection config
    const conn = this.connections.get(dev.id);
    if (conn && conn.ip !== dev.ip) {
      conn.disconnect();
      this.handleDeviceUp(dev);
    }
  }

  handleDeviceDown(dev) {
    const conn = this.connections.get(dev.id);
    if (conn) {
      conn.disconnect();
    }
  }

  // Aggregate states and apply Group Topology Collapse
  getActiveSessions() {
    const sessions = [];
    const memberUuids = new Set();

    // 1. Gather all dynamic groups and collect member list
    for (const [id, state] of this.registry.entries()) {
      if (state.active && state.model === 'Google Cast Group') {
        state.members.forEach(m => {
          if (m.id) {
            memberUuids.add(m.id.replace(/[-]/g, '').toLowerCase());
          }
        });
      }
    }

    // 2. Build list of active streams, filtering out child nodes of active groups
    for (const [id, state] of this.registry.entries()) {
      if (!state.active) continue;

      const sanitizedId = id ? id.replace(/[-]/g, '').toLowerCase() : '';
      // Collapse check: if this device is a member of an active group, hide its master card
      if (memberUuids.has(sanitizedId)) {
        continue;
      }

      sessions.push(state);
    }

    return sessions;
  }

  // Set speaker volume by ID
  setSpeakerVolume(deviceId, level) {
    const targetId = deviceId ? deviceId.replace(/[-]/g, '').toLowerCase() : '';
    
    // Find the connection by matching sanitized IDs
    let conn = null;
    for (const [id, connection] of this.connections.entries()) {
      const sanitizedId = id ? id.replace(/[-]/g, '').toLowerCase() : '';
      if (sanitizedId === targetId) {
        conn = connection;
        break;
      }
    }

    if (conn) {
      conn.setVolume(level);
    } else {
      // It might be a member speaker controlled through a group.
      // Search groups to see if we can locate the member and target its connection.
      for (const [groupId, groupConn] of this.connections.entries()) {
        if (groupConn.model === 'Google Cast Group') {
          const hasMember = groupConn.state.members.some(m => {
            const memberId = m.id ? m.id.replace(/[-]/g, '').toLowerCase() : '';
            return memberId === targetId;
          });
          if (hasMember) {
            // Find connection matching targetId
            for (const [id, c] of this.connections.entries()) {
              const sanitizedId = id ? id.replace(/[-]/g, '').toLowerCase() : '';
              if (sanitizedId === targetId) {
                c.setVolume(level);
                return;
              }
            }
          }
        }
      }
    }
  }

  // Send control commands (play/pause/seek)
  play(deviceId) {
    const conn = this.connections.get(deviceId);
    if (conn) conn.play();
  }

  pause(deviceId) {
    const conn = this.connections.get(deviceId);
    if (conn) conn.pause();
  }

  seek(deviceId, seconds) {
    const conn = this.connections.get(deviceId);
    if (conn) conn.seek(seconds);
  }

  playNext(deviceId) {
    const conn = this.connections.get(deviceId);
    if (conn) conn.queueNext();
  }

  playPrev(deviceId) {
    const conn = this.connections.get(deviceId);
    if (conn) conn.queuePrev();
  }

  emitRegistryUpdate() {
    this.emit('sessions-update', this.getActiveSessions());
  }
}

module.exports = {
  CastDeviceConnection,
  CastClientManager
};
