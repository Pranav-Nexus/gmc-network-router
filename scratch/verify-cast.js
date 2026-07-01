const assert = require('assert');
const { CastClientManager } = require('../cast-client');

// Mock Discovery class to prevent real network calls
class MockDiscovery {
  constructor() {
    this.events = {};
  }
  on(event, cb) {
    this.events[event] = cb;
  }
  start() {}
  stop() {}
}

function runTests() {
  console.log('--- Starting GMC Network Router Core Unit Tests ---');
  
  testGroupCollapse();
  testTimeInterpolation();
  
  console.log('\n--- All Core Tests Passed Successfully! ---');
}

function testGroupCollapse() {
  console.log('\n[Test 1] Testing Group Topology Collapsing...');
  
  const mockDiscovery = new MockDiscovery();
  const manager = new CastClientManager(mockDiscovery);

  // 1. Define states representing a Cast Group and its member speakers
  const groupState = {
    id: 'group-123',
    friendlyName: 'Living Room Group',
    model: 'Google Cast Group',
    ip: '192.168.1.100',
    active: true,
    appName: 'Spotify',
    volume: { level: 0.8, muted: false },
    media: { title: 'Hotel California', artist: 'Eagles', duration: 390, currentTime: 20, playbackRate: 1, updatedAt: Date.now() },
    members: [
      { id: 'speaker-a', name: 'Left Speaker', volume: 0.7, muted: false },
      { id: 'speaker-b', name: 'Right Speaker', volume: 0.7, muted: false }
    ]
  };

  const speakerAState = {
    id: 'speaker-a',
    friendlyName: 'Left Speaker',
    model: 'Google Home Mini',
    ip: '192.168.1.101',
    active: true,
    appName: 'Spotify',
    volume: { level: 0.7, muted: false },
    media: { title: 'Hotel California', artist: 'Eagles', duration: 390, currentTime: 20, playbackRate: 1, updatedAt: Date.now() },
    members: []
  };

  const speakerBState = {
    id: 'speaker-b',
    friendlyName: 'Right Speaker',
    model: 'Google Home Mini',
    ip: '192.168.1.102',
    active: true,
    appName: 'Spotify',
    volume: { level: 0.7, muted: false },
    media: { title: 'Hotel California', artist: 'Eagles', duration: 390, currentTime: 20, playbackRate: 1, updatedAt: Date.now() },
    members: []
  };

  // Add a third independent active speaker casting something else
  const independentSpeakerState = {
    id: 'speaker-c',
    friendlyName: 'Kitchen Speaker',
    model: 'Nest Hub',
    ip: '192.168.1.103',
    active: true,
    appName: 'YouTube Music',
    volume: { level: 0.5, muted: false },
    media: { title: 'Shake It Off', artist: 'Taylor Swift', duration: 219, currentTime: 50, playbackRate: 1, updatedAt: Date.now() },
    members: []
  };

  // 2. Load states into manager's registry
  manager.registry.set(groupState.id, groupState);
  manager.registry.set(speakerAState.id, speakerAState);
  manager.registry.set(speakerBState.id, speakerBState);
  manager.registry.set(independentSpeakerState.id, independentSpeakerState);

  // 3. Request active sessions (should collapse speaker-a and speaker-b)
  const activeSessions = manager.getActiveSessions();

  console.log(`Active Sessions Count: ${activeSessions.length} (Expected: 2)`);
  assert.strictEqual(activeSessions.length, 2, 'Should collapse members and return exactly 2 active sessions');

  const sessionIds = activeSessions.map(s => s.id);
  console.log('Resulting active session IDs:', sessionIds);
  
  assert.ok(sessionIds.includes('group-123'), 'Should include the Group session');
  assert.ok(sessionIds.includes('speaker-c'), 'Should include the independent Kitchen Speaker');
  assert.ok(!sessionIds.includes('speaker-a'), 'Should COLLAPSE and hide Left Speaker card');
  assert.ok(!sessionIds.includes('speaker-b'), 'Should COLLAPSE and hide Right Speaker card');

  console.log('=> Group Topology Collapse test passed!');
}

function testTimeInterpolation() {
  console.log('\n[Test 2] Testing Time Interpolation Logic...');

  // Helper simulating renderer.js progress calculation
  function calculateLocalTime(session, mockNow) {
    const duration = session.media.duration || 0;
    const elapsed = (mockNow - session.media.updatedAt) / 1000;
    let localTime = session.media.currentTime + elapsed * session.media.playbackRate;
    
    if (localTime > duration) {
      localTime = duration;
    }
    return localTime;
  }

  const mockStart = Date.now();

  // Case A: Stream is playing (playbackRate = 1)
  const playingSession = {
    media: {
      duration: 200,
      currentTime: 50,
      playbackRate: 1,
      updatedAt: mockStart
    }
  };

  // Check progress 5.5 seconds later
  const timePlay = calculateLocalTime(playingSession, mockStart + 5500);
  console.log(`Playing Session Time after 5.5s: ${timePlay}s (Expected: 55.5s)`);
  assert.strictEqual(timePlay, 55.5, 'Should correctly interpolate playing track position');

  // Check progress capped at duration
  const timeCap = calculateLocalTime(playingSession, mockStart + 160000);
  console.log(`Playing Session Time after 160s (exceeding duration): ${timeCap}s (Expected: 200s)`);
  assert.strictEqual(timeCap, 200, 'Should cap interpolated time at track duration');

  // Case B: Stream is paused (playbackRate = 0)
  const pausedSession = {
    media: {
      duration: 200,
      currentTime: 50,
      playbackRate: 0,
      updatedAt: mockStart
    }
  };

  // Check progress 10 seconds later
  const timePause = calculateLocalTime(pausedSession, mockStart + 10000);
  console.log(`Paused Session Time after 10s: ${timePause}s (Expected: 50s)`);
  assert.strictEqual(timePause, 50, 'Should not increment position if paused (playbackRate = 0)');

  console.log('=> Time Interpolation test passed!');
}

runTests();
