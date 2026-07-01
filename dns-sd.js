const mdnsFactory = require('multicast-dns');
const EventEmitter = require('events');
const os = require('os');

function getActiveInterfaceIPs() {
  const interfaces = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(interfaces)) {
    for (const net of interfaces[name]) {
      // Filter external IPv4 addresses
      if (net.family === 'IPv4' && !net.internal) {
        // Skip Npcap/loopback link-local addresses
        if (net.address.startsWith('169.254.')) continue;
        ips.push(net.address);
      }
    }
  }
  return ips;
}

class CastDiscovery extends EventEmitter {
  constructor() {
    super();
    this.devices = new Map(); // serviceName -> device details
    this.hostnameToService = new Map(); // hostname -> serviceName
    this.queryInterval = null;
    this.timeoutCheckInterval = null;
    this.active = false;
    this.mdnsInstances = [];
  }

  start() {
    if (this.active) return;
    this.active = true;
    
    this.mdnsInstances = [];
    const ips = getActiveInterfaceIPs();
    console.log('[mDNS] Active network interface IPs detected:', ips);
    
    // Bind an mDNS socket client explicitly to each interface
    ips.forEach(ip => {
      try {
        const mdns = mdnsFactory({ interface: ip });
        mdns.on('response', (packet) => this.handlePacket(packet));
        mdns.on('query', (packet) => this.handlePacket(packet));
        this.mdnsInstances.push(mdns);
        console.log(`[mDNS] Bound mDNS listener successfully to interface: ${ip}`);
      } catch (err) {
        console.error(`[mDNS] Failed to bind to interface ${ip}:`, err.message);
      }
    });

    // Fallback if no specific interface binds succeeded
    if (this.mdnsInstances.length === 0) {
      console.log('[mDNS] No specific interface bounds succeeded. Falling back to default wildcards...');
      try {
        const mdns = mdnsFactory();
        mdns.on('response', (packet) => this.handlePacket(packet));
        mdns.on('query', (packet) => this.handlePacket(packet));
        this.mdnsInstances.push(mdns);
      } catch (err) {
        console.error('[mDNS] Default fallback failed:', err.message);
      }
    }
    
    // Immediate query probe
    this.discover();
    
    // Active periodic probing (30s)
    this.queryInterval = setInterval(() => {
      this.discover();
    }, 30000);

    // Stale device timeout check (10s)
    this.timeoutCheckInterval = setInterval(() => {
      this.checkTimeouts();
    }, 10000);
  }

  stop() {
    if (!this.active) return;
    this.active = false;
    
    if (this.queryInterval) {
      clearInterval(this.queryInterval);
      this.queryInterval = null;
    }
    if (this.timeoutCheckInterval) {
      clearInterval(this.timeoutCheckInterval);
      this.timeoutCheckInterval = null;
    }

    this.mdnsInstances.forEach(mdns => {
      try {
        mdns.destroy(); // destroy / close the underlying UDP sockets
      } catch (e) {}
    });
    this.mdnsInstances = [];
  }

  discover() {
    this.mdnsInstances.forEach(mdns => {
      try {
        // Broadcast PTR query for _googlecast._tcp.local
        mdns.query({
          questions: [
            {
              name: '_googlecast._tcp.local',
              type: 'PTR'
            }
          ]
        });
      } catch (e) {
        console.error('[mDNS] Error sending discovery query:', e.message);
      }
    });
  }

  handlePacket(packet) {
    const records = [
      ...(packet.answers || []),
      ...(packet.additionals || []),
      ...(packet.authorities || [])
    ];

    let updated = false;
    
    if (records.length > 0) {
      const hasCastRecord = records.some(r => r.name.includes('_googlecast') || (r.data && typeof r.data === 'string' && r.data.includes('_googlecast')));
      if (hasCastRecord) {
        console.log(`[mDNS] Cast-related packet received with ${records.length} records.`);
      }
    }

    // Phase 1: Process PTR records to initialize services
    for (const r of records) {
      if (r.type === 'PTR' && r.name === '_googlecast._tcp.local') {
        const serviceName = r.data;
        if (!this.devices.has(serviceName)) {
          console.log('[mDNS] Discovered new Cast Service:', serviceName);
          this.devices.set(serviceName, {
            serviceName,
            friendlyName: '',
            model: '',
            id: '', // UUID
            ip: '',
            port: 8009,
            resolved: false,
            lastSeen: Date.now()
          });
          updated = true;
        }
      }
    }

    // Phase 2: Process SRV, TXT, A records
    for (const r of records) {
      const name = r.name;
      const isCastService = name.endsWith('._googlecast._tcp.local');
      
      if (isCastService) {
        let dev = this.devices.get(name);
        if (!dev) {
          dev = {
            serviceName: name,
            friendlyName: '',
            model: '',
            id: '',
            ip: '',
            port: 8009,
            resolved: false,
            lastSeen: Date.now()
          };
          this.devices.set(name, dev);
        }
        
        dev.lastSeen = Date.now();

        if (r.type === 'SRV') {
          const target = r.data.target; // hostname, e.g. xxxx.local
          const port = r.data.port;
          dev.port = port;
          dev.hostname = target;
          this.hostnameToService.set(target, name);
          updated = true;
        } else if (r.type === 'TXT') {
          const txt = this.parseTxt(r.data);
          if (txt.fn) dev.friendlyName = txt.fn;
          if (txt.md) dev.model = txt.md;
          if (txt.id) dev.id = txt.id;
          updated = true;
        }
      }
    }

    // Phase 3: Process IP address records (A and AAAA)
    for (const r of records) {
      if (r.type === 'A' || r.type === 'AAAA') {
        const hostname = r.name;
        const serviceName = this.hostnameToService.get(hostname);
        
        if (serviceName) {
          const dev = this.devices.get(serviceName);
          if (dev) {
            dev.lastSeen = Date.now();
            
            if (r.type === 'A') {
              dev.ip = r.data;
              updated = true;
            } else if (r.type === 'AAAA' && !dev.ip) {
              dev.ip = r.data;
              updated = true;
            }
          }
        }
      }
    }

    // Phase 4: Promote resolved devices
    if (updated) {
      for (const [serviceName, dev] of this.devices.entries()) {
        if (!dev.resolved && dev.ip && dev.port && dev.friendlyName && dev.id) {
          dev.resolved = true;
          console.log(`[mDNS] Resolved Cast Device: Name="${dev.friendlyName}", Model="${dev.model}", IP=${dev.ip}, Port=${dev.port}, ID=${dev.id}`);
          this.emit('device-up', {
            id: dev.id,
            friendlyName: dev.friendlyName,
            model: dev.model,
            ip: dev.ip,
            port: dev.port
          });
        } else if (dev.resolved) {
          this.emit('device-update', {
            id: dev.id,
            friendlyName: dev.friendlyName,
            model: dev.model,
            ip: dev.ip,
            port: dev.port
          });
        }
      }
    }
  }

  parseTxt(data) {
    const txt = {};
    if (Array.isArray(data)) {
      for (const item of data) {
        let str;
        if (Buffer.isBuffer(item)) {
          str = item.toString('utf8');
        } else if (typeof item === 'string') {
          str = item;
        } else {
          continue;
        }
        
        const idx = str.indexOf('=');
        if (idx !== -1) {
          const key = str.substring(0, idx);
          const value = str.substring(idx + 1);
          txt[key] = value;
        }
      }
    }
    return txt;
  }

  checkTimeouts() {
    const now = Date.now();
    const TIMEOUT_MS = 60000;
    
    for (const [serviceName, dev] of this.devices.entries()) {
      if (now - dev.lastSeen > TIMEOUT_MS) {
        this.devices.delete(serviceName);
        if (dev.hostname) {
          this.hostnameToService.delete(dev.hostname);
        }
        if (dev.resolved) {
          this.emit('device-down', {
            id: dev.id,
            friendlyName: dev.friendlyName,
            ip: dev.ip
          });
        }
      }
    }
  }

  removeDevice(id) {
    for (const [serviceName, dev] of this.devices.entries()) {
      if (dev.id === id) {
        this.devices.delete(serviceName);
        if (dev.hostname) {
          this.hostnameToService.delete(dev.hostname);
        }
        if (dev.resolved) {
          this.emit('device-down', {
            id: dev.id,
            friendlyName: dev.friendlyName,
            ip: dev.ip
          });
        }
        break;
      }
    }
  }
}

module.exports = CastDiscovery;
