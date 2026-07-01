// UI State registry
let activeSessions = [];
let selectedGroupId = null; // Session ID of the group currently inspected in the mixer
let isScrubbingDeviceId = null; // Tracks if user is currently scrubbing a timeline
let expandedDevices = new Set(); // Tracks which speaker volume sections are expanded
let currentSlideIndex = 0; // Active slide page index in horizontal carousel

// Dynamic cover art theme color extraction
const colorCache = new Map();

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h, s, l = (max + min) / 2;

  if (max === min) {
    h = s = 0;
  } else {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = (g - b) / d + (g < b ? 6 : 0); break;
      case g: h = (b - r) / d + 2; break;
      case b: h = (r - g) / d + 4; break;
    }
    h /= 6;
  }
  return [Math.round(h * 360), s, l];
}

function extractAndApplyThemeColor(imageUrl) {
  if (!imageUrl) {
    document.documentElement.style.setProperty('--theme-accent-start', 'var(--accent-purple)');
    document.documentElement.style.setProperty('--theme-accent-end', 'var(--accent-blue)');
    return;
  }

  if (colorCache.has(imageUrl)) {
    const theme = colorCache.get(imageUrl);
    document.documentElement.style.setProperty('--theme-accent-start', theme.startColor);
    document.documentElement.style.setProperty('--theme-accent-end', theme.endColor);
    return;
  }

  const img = new Image();
  img.crossOrigin = 'Anonymous';
  img.onload = function() {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 5;
      canvas.height = 5;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, 5, 5);
      const data = ctx.getImageData(0, 0, 5, 5).data;

      let r = 0, g = 0, b = 0, count = 0;
      for (let i = 0; i < data.length; i += 4) {
        r += data[i];
        g += data[i+1];
        b += data[i+2];
        count++;
      }
      r = Math.round(r / count);
      g = Math.round(g / count);
      b = Math.round(b / count);

      const [h, s, l] = rgbToHsl(r, g, b);
      const targetL = Math.max(l, 0.45);
      const targetS = Math.max(s, 0.6);
      const startColor = `hsl(${h}, ${Math.round(targetS * 100)}%, ${Math.round(targetL * 100)}%)`;
      const endColor = `hsl(${(h + 35) % 360}, ${Math.round(targetS * 100)}%, ${Math.round(targetL * 100)}%)`;

      colorCache.set(imageUrl, { startColor, endColor });
      document.documentElement.style.setProperty('--theme-accent-start', startColor);
      document.documentElement.style.setProperty('--theme-accent-end', endColor);
    } catch (e) {
      console.error('[ColorExtraction] Error extracting color:', e);
      document.documentElement.style.setProperty('--theme-accent-start', 'var(--accent-purple)');
      document.documentElement.style.setProperty('--theme-accent-end', 'var(--accent-blue)');
    }
  };
  img.onerror = () => {
    document.documentElement.style.setProperty('--theme-accent-start', 'var(--accent-purple)');
    document.documentElement.style.setProperty('--theme-accent-end', 'var(--accent-blue)');
  };
  img.src = imageUrl;
}

function setupMarquee(containerEl, textClass) {
  if (!containerEl) return;
  const textEl = containerEl.querySelector(`.${textClass}`);
  if (!textEl) return;

  const originalText = textEl.getAttribute('data-original') || textEl.textContent.trim();
  textEl.setAttribute('data-original', originalText);
  containerEl.innerHTML = `<span class="${textClass}" data-original="${originalText}">${originalText}</span>`;
  
  const newTextEl = containerEl.querySelector(`.${textClass}`);
  const containerWidth = containerEl.clientWidth;
  const textWidth = newTextEl.scrollWidth;

  if (textWidth > containerWidth) {
    const spacer = '&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;';
    containerEl.innerHTML = `
      <div class="marquee-wrapper">
        <span class="${textClass} marquee-segment">${originalText}</span>
        <span class="marquee-spacer">${spacer}</span>
        <span class="${textClass} marquee-segment" aria-hidden="true">${originalText}</span>
        <span class="marquee-spacer">${spacer}</span>
      </div>
    `;
    
    const wrapper = containerEl.querySelector('.marquee-wrapper');
    const speed = 35; // px per sec
    const duration = textWidth / speed;
    wrapper.style.animationDuration = `${Math.max(5, duration)}s`;
    wrapper.classList.add('should-animate');
  }
}


function updateActiveThemeColor() {
  const groupedSessions = [];
  const keysVisited = new Set();
  activeSessions.forEach(s => {
    const key = `${s.media.title || ''}|||${s.media.artist || ''}`;
    if (!keysVisited.has(key)) {
      keysVisited.add(key);
      groupedSessions.push(s);
    }
  });

  if (groupedSessions.length > 0 && currentSlideIndex < groupedSessions.length) {
    const activeSession = groupedSessions[currentSlideIndex];
    if (activeSession.media && activeSession.media.imageUrl) {
      extractAndApplyThemeColor(activeSession.media.imageUrl);
      return;
    }
  }
  extractAndApplyThemeColor(null);
}

// Throttle helper for volume sliders
function throttle(fn, limit) {
  let lastFunc;
  let lastRan;
  return function(...args) {
    const context = this;
    if (!lastRan) {
      fn.apply(context, args);
      lastRan = Date.now();
    } else {
      clearTimeout(lastFunc);
      lastFunc = setTimeout(function() {
        if ((Date.now() - lastRan) >= limit) {
          fn.apply(context, args);
          lastRan = Date.now();
        }
      }, limit - (Date.now() - lastRan));
    }
  }
}

function debounce(func, wait) {
  let timeout;
  return function(...args) {
    clearTimeout(timeout);
    timeout = setTimeout(() => func.apply(this, args), wait);
  };
}

// Format duration in seconds to MM:SS
function formatTime(seconds) {
  if (isNaN(seconds) || seconds === null || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

// Generate initials for artwork fallback
function getInitials(title, subtitle) {
  const parts = [];
  if (title) parts.push(title.charAt(0));
  if (subtitle && subtitle !== 'Generic Cast Session') parts.push(subtitle.charAt(0));
  return parts.join('').toUpperCase() || '?';
}

// Window control listeners
const btnMinimize = document.getElementById('btn-minimize');
if (btnMinimize) {
  btnMinimize.addEventListener('click', () => {
    window.windowManager.minimize();
  });
}

document.getElementById('btn-close').addEventListener('click', () => {
  window.windowManager.hide();
});

document.getElementById('btn-back-to-media').addEventListener('click', () => {
  slidePage('page-media');
  selectedGroupId = null;
});

// Slide between pages
function slidePage(targetPageId) {
  const pageMedia = document.getElementById('page-media');
  const pageMixer = document.getElementById('page-mixer');
  
  if (targetPageId === 'page-media') {
    pageMixer.classList.remove('slide-in');
    pageMedia.classList.remove('slide-out');
  } else if (targetPageId === 'page-mixer') {
    pageMedia.classList.add('slide-out');
    pageMixer.classList.add('slide-in');
  }
}

// Request initial window mode
window.windowManager.requestInitialMode();
window.windowManager.onModeChanged(({ mode }) => {
  // Can be used to change icon / header decorations if needed
});

// Listen for sessions update
window.cast.onSessionsUpdate((sessions) => {
  try {
    activeSessions = sessions;
    renderMediaPage();
    
    // If mixer is open, verify the primary session still exists
    if (selectedGroupId) {
      const primarySession = activeSessions.find(s => s.id === selectedGroupId);
      if (primarySession) {
        // Find all sessions playing the same track
        const matchingSessions = activeSessions.filter(s => 
          (s.media.title === primarySession.media.title) && 
          (s.media.artist === primarySession.media.artist)
        );
        renderMixerPage(matchingSessions);
      } else {
        // Primary session disconnected or stopped casting, return to media view
        slidePage('page-media');
        selectedGroupId = null;
      }
    }
  } catch (err) {
    console.error('[Renderer] Error handling sessions update:', err.stack || err.message);
  }
});

// Render Page 1 (Active Media Cards)
function renderMediaPage() {
  const streamsContainer = document.getElementById('streams-container');
  const noStreams = document.getElementById('no-streams');
  const carouselViewport = document.querySelector('.carousel-viewport');
  const carouselDots = document.getElementById('carousel-dots');
  
  if (activeSessions.length === 0) {
    if (carouselViewport) carouselViewport.style.display = 'none';
    if (carouselDots) carouselDots.style.display = 'none';
    noStreams.style.display = 'flex';
    return;
  }
  
  noStreams.style.display = 'none';
  if (carouselViewport) carouselViewport.style.display = 'block';
  if (carouselDots) carouselDots.style.display = 'flex';
  streamsContainer.style.display = 'flex';
  
  // Group sessions by media content (title + artist)
  const groups = new Map();
  activeSessions.forEach(session => {
    const key = `${session.media.title || ''}|||${session.media.artist || ''}`;
    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key).push(session);
  });
  
  // Clamp slide index to valid range
  if (currentSlideIndex >= groups.size) {
    currentSlideIndex = Math.max(0, groups.size - 1);
  }
  streamsContainer.style.setProperty('--current-slide', currentSlideIndex);
  
  // Cleanup cards for sessions that are no longer active
  const activeIds = new Set(Array.from(groups.values()).map(sessions => sessions[0].id));
  Array.from(streamsContainer.children).forEach(child => {
    if (!activeIds.has(child.dataset.id)) {
      child.remove();
    }
  });

  const playSvg = `<svg viewBox="0 0 24 24" class="icon-svg"><path d="M8 5v14l11-7z"/></svg>`;
  const pauseSvg = `<svg viewBox="0 0 24 24" class="icon-svg"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>`;
  const castIconSvg = `<svg viewBox="0 0 24 24" class="icon-svg" style="width: 12px; height: 12px; fill: currentColor;"><path d="M1 18v3h3c0-1.66-1.34-3-3-3zm0-4v2c2.76 0 5 2.24 5 5h2c0-3.87-3.13-7-7-7zm0-4v2c4.97 0 9 4.03 9 9h2c0-6.08-4.93-11-11-11zm20-7H3c-1.1 0-2 .9-2 2v3h2V5h18v14h-7v2h7c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2z"/></svg>`;
  const prevSvg = `<svg viewBox="0 0 24 24" class="icon-svg"><path d="M6 6h2v12H6zm3.5 6l8.5 6V6z"/></svg>`;
  const nextSvg = `<svg viewBox="0 0 24 24" class="icon-svg"><path d="M6 18l8.5-6L6 6zm9-12h2v12h-2z"/></svg>`;
  const speakerSvg = `<svg viewBox="0 0 24 24" class="icon-svg" style="width:14px;height:14px;fill:currentColor;"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02z"/></svg>`;

  groups.forEach((sessions, groupKey) => {
    try {
      const primary = sessions[0];
      const deviceMap = new Map();
      sessions.forEach(s => {
        const isGroup = s.model === 'Google Cast Group';
        if (isGroup && s.members && s.members.length > 0) {
          s.members.forEach(m => {
            deviceMap.set(m.name, { id: m.id, name: m.name, volume: m.volume, sessionId: s.id });
          });
        } else {
          deviceMap.set(s.friendlyName, { id: s.id, name: s.friendlyName, volume: s.volume, sessionId: s.id });
        }
      });
      const allDevices = Array.from(deviceMap.values());

      let card = streamsContainer.querySelector(`.stream-card[data-id="${primary.id}"]`);
      let isNew = false;

      if (!card) {
        card = document.createElement('div');
        card.className = 'stream-card';
        card.dataset.id = primary.id;
        isNew = true;
      }

      const isTrackChanged = card.dataset.trackKey !== groupKey;
      const isPlaying = primary.media.isPlaying;
      const duration = primary.media.duration || 0;
      const currentTime = primary.media.currentTime || 0;
      const progressPercent = duration > 0 ? (currentTime / duration) * 100 : 0;
      const primaryVolPct = Math.round(primary.volume.level * 100);

      if (isNew || isTrackChanged) {
        card.dataset.trackKey = groupKey;
        let artHtml = '';
        if (primary.media.imageUrl) {
          artHtml = `<img src="${primary.media.imageUrl}" class="artwork" alt="Album Art" onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';">`;
        }
        const initials = getInitials(primary.media.title, primary.media.artist);
        artHtml += `<div class="artwork-fallback" style="${primary.media.imageUrl ? 'display:none;' : ''}">${initials}</div>`;

        const deviceCountHtml = `
          <span class="device-count-compact-badge">
            ${speakerSvg}
            <span>${allDevices.length}</span>
          </span>
        `;

        const bgArtHtml = primary.media.imageUrl ? `<div class="card-bg-art" style="background-image: url('${primary.media.imageUrl}');"></div>` : '';

        card.innerHTML = `
          ${bgArtHtml}
          <div class="stream-header-row">
            <div class="artwork-container">${artHtml}</div>
            <div class="meta-info">
              <div class="track-title-container marquee-container">
                <span class="track-title">${primary.media.title || 'Unknown Track'}</span>
              </div>
              <div class="track-artist-container marquee-container">
                <span class="track-artist">${primary.media.artist || 'Unknown Artist'}</span>
              </div>
            </div>
            <div class="playback-controls">
              <button class="btn-icon btn-prev no-drag" title="Previous Track">
                ${prevSvg}
              </button>
              <button class="btn-icon btn-play-pause no-drag" title="${isPlaying ? 'Pause' : 'Play'}">
                ${isPlaying ? pauseSvg : playSvg}
              </button>
              <button class="btn-icon btn-next no-drag" title="Next Track">
                ${nextSvg}
              </button>
            </div>
          </div>

          <div class="timeline-block">
            <div class="time-labels">
              <span class="lbl-current-time">${formatTime(currentTime)}</span>
              <span class="lbl-total-duration">${formatTime(duration)}</span>
            </div>
            <input type="range" class="slider-custom slider-timeline no-drag" min="0" max="${duration}" value="${currentTime}" step="0.5" style="--timeline-val: ${progressPercent}%">
          </div>

          <div class="card-bottom-bar">
            <div class="device-info-badge clickable no-drag" title="Manage Speaker Volumes">
              ${castIconSvg}
              <div class="device-name-container marquee-container">
                <span class="device-name-text">${primary.friendlyName}</span>
              </div>
              ${deviceCountHtml}
            </div>
            <div class="volume-inline no-drag">
              <svg viewBox="0 0 24 24" class="icon-svg vol-icon"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02z"/></svg>
              <input type="range" class="slider-custom slider-card-volume no-drag" data-device-id="${primary.id}" min="0" max="1" step="0.01" value="${primary.volume.level}" style="--volume-val: ${primaryVolPct}%">
            </div>
          </div>
        `;

        // Timeline range scrub events
        const timeline = card.querySelector('.slider-timeline');
        const lblCurrentTime = card.querySelector('.lbl-current-time');

        timeline.addEventListener('input', (e) => {
          isScrubbingDeviceId = primary.id;
          const val = parseFloat(e.target.value);
          lblCurrentTime.textContent = formatTime(val);
          const percent = duration > 0 ? (val / duration) * 100 : 0;
          timeline.style.setProperty('--timeline-val', `${percent}%`);
        });

        timeline.addEventListener('change', (e) => {
          const val = parseFloat(e.target.value);
          sessions.forEach(s => window.cast.seek(s.id, val));
          primary.media.currentTime = val;
          primary.media.updatedAt = Date.now();
          setTimeout(() => {
            if (isScrubbingDeviceId === primary.id) {
              isScrubbingDeviceId = null;
            }
          }, 300);
        });

        // Volume range scrub events (all sliders in the card)
        const volumeSliders = card.querySelectorAll('.slider-card-volume');
        volumeSliders.forEach(slider => {
          const devId = slider.dataset.deviceId;
          const sendVolumeSet = throttle((level) => {
            window.cast.setVolume(devId, level);
          }, 100);

          slider.addEventListener('input', (e) => {
            const val = parseFloat(e.target.value);
            const percent = Math.round(val * 100);
            slider.style.setProperty('--volume-val', `${percent}%`);
            sendVolumeSet(val);
          });
        });

        // Skip Previous
        card.querySelector('.btn-prev').addEventListener('click', () => {
          sessions.forEach(s => window.cast.playPrev(s.id));
        });

        // Skip Next
        card.querySelector('.btn-next').addEventListener('click', () => {
          sessions.forEach(s => window.cast.playNext(s.id));
        });

        // Play/Pause
        card.querySelector('.btn-play-pause').addEventListener('click', () => {
          if (primary.media.isPlaying) {
            sessions.forEach(s => window.cast.pause(s.id));
            primary.media.isPlaying = false;
          } else {
            sessions.forEach(s => window.cast.play(s.id));
            primary.media.isPlaying = true;
            primary.media.updatedAt = Date.now();
          }
          renderMediaPage();
        });

        // Click speaker name badge to open granular mixer
        const badgeInfo = card.querySelector('.device-info-badge.clickable');
        if (badgeInfo) {
          badgeInfo.addEventListener('click', () => {
            selectedGroupId = primary.id;
            const matchingSessions = activeSessions.filter(s => 
              (s.media.title === primary.media.title) && 
              (s.media.artist === primary.media.artist)
            );
            renderMixerPage(matchingSessions);
            slidePage('page-mixer');
          });
        }



        streamsContainer.appendChild(card);
      } else {
        // Update dynamic states in-place
        const btnPlayPause = card.querySelector('.btn-play-pause');
        if (btnPlayPause) {
          btnPlayPause.title = isPlaying ? 'Pause' : 'Play';
          btnPlayPause.innerHTML = isPlaying ? pauseSvg : playSvg;
        }

        const volumeSliders = card.querySelectorAll('.slider-card-volume');
        volumeSliders.forEach(slider => {
          const devId = slider.dataset.deviceId;
          const dev = allDevices.find(d => d.id === devId);
          if (dev) {
            slider.value = dev.volume.level;
            slider.style.setProperty('--volume-val', `${Math.round(dev.volume.level * 100)}%`);
          }
        });

        const timeline = card.querySelector('.slider-timeline');
        const lblCurrentTime = card.querySelector('.lbl-current-time');
        const lblTotalDuration = card.querySelector('.lbl-total-duration');
        if (timeline && primary.id !== isScrubbingDeviceId) {
          timeline.max = duration;
          timeline.value = currentTime;
          timeline.style.setProperty('--timeline-val', `${progressPercent}%`);
        }
        if (lblCurrentTime && primary.id !== isScrubbingDeviceId) lblCurrentTime.textContent = formatTime(currentTime);
        if (lblTotalDuration) lblTotalDuration.textContent = formatTime(duration);
      }
    } catch (cardErr) {
      console.error(`[Renderer] Error rendering stream card:`, cardErr.stack || cardErr.message);
    }
  });

  // Render dynamic dots below the track
  if (carouselDots) {
    carouselDots.innerHTML = '';
    const dotCount = groups.size;
    if (dotCount > 1) {
      for (let i = 0; i < dotCount; i++) {
        const dot = document.createElement('div');
        dot.className = `carousel-dot${i === currentSlideIndex ? ' active' : ''}`;
        dot.addEventListener('click', () => {
          currentSlideIndex = i;
          streamsContainer.style.setProperty('--current-slide', currentSlideIndex);
          document.querySelectorAll('.carousel-dot').forEach((d, idx) => {
            d.classList.toggle('active', idx === currentSlideIndex);
          });
          updateActiveThemeColor();
        });
        carouselDots.appendChild(dot);
      }
    }
  }

  // 3. Dynamically enable marquee text scrolling for track details and device badges
  setTimeout(() => {
    streamsContainer.querySelectorAll('.stream-card').forEach(card => {
      setupMarquee(card.querySelector('.track-title-container'), 'track-title');
      setupMarquee(card.querySelector('.track-artist-container'), 'track-artist');
      setupMarquee(card.querySelector('.device-name-container'), 'device-name-text');
    });
  }, 50);

  // Update dynamic colors based on cover art HSL
  updateActiveThemeColor();
}

// Render Page 2 (Granular Speaker Mixer)
function renderMixerPage(sessions) {
  const sessionsArray = Array.isArray(sessions) ? sessions : [sessions];
  const mixerContainer = document.getElementById('mixer-container');
  mixerContainer.innerHTML = '';

  const volumeUpSvg = `<svg viewBox="0 0 24 24" class="icon-svg"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02z"/></svg>`;
  const muteSvg = `<svg viewBox="0 0 24 24" class="icon-svg"><path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.21.05-.42.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/></svg>`;

  // 1. Prepend cover art background matching active track to the mixer-card
  const firstSession = sessionsArray.find(s => s.media && s.media.imageUrl);
  const bgArtUrl = firstSession ? firstSession.media.imageUrl : '';
  const mixerCard = document.querySelector('.mixer-card');
  if (mixerCard) {
    let bgArtEl = mixerCard.querySelector('.card-bg-art');
    if (!bgArtEl) {
      bgArtEl = document.createElement('div');
      bgArtEl.className = 'card-bg-art';
      mixerCard.insertBefore(bgArtEl, mixerCard.firstChild);
    }
    if (bgArtUrl) {
      bgArtEl.style.backgroundImage = `url('${bgArtUrl}')`;
      bgArtEl.style.display = 'block';
    } else {
      bgArtEl.style.display = 'none';
    }
  }

  // 2. Render each speaker as a tile
  const addedIds = new Set();
  sessionsArray.forEach(session => {
    if (session.model === 'Google Cast Group' && session.members && session.members.length > 0) {
      session.members.forEach(member => {
        const sanitizedId = member.id ? member.id.replace(/[-]/g, '').toLowerCase() : '';
        if (!addedIds.has(sanitizedId)) {
          addedIds.add(sanitizedId);
          const tile = createMixerTile(member.id, member.name, member.volume, member.muted, volumeUpSvg, muteSvg);
          mixerContainer.appendChild(tile);
        }
      });
    } else {
      const sanitizedId = session.id ? session.id.replace(/[-]/g, '').toLowerCase() : '';
      if (!addedIds.has(sanitizedId)) {
        addedIds.add(sanitizedId);
        const tile = createMixerTile(session.id, session.friendlyName, session.volume.level, session.volume.muted, volumeUpSvg, muteSvg);
        mixerContainer.appendChild(tile);
      }
    }
  });

  // 3. Dynamically enable marquee text scrolling for overflowing device names
  mixerContainer.querySelectorAll('.mixer-tile').forEach(tile => {
    const nameEl = tile.querySelector('.mixer-device-name');
    const containerEl = tile.querySelector('.mixer-device-name-container');
    if (nameEl && containerEl) {
      const scrollDist = nameEl.scrollWidth - containerEl.clientWidth;
      if (scrollDist > 0) {
        nameEl.style.setProperty('--scroll-dist', `-${scrollDist}px`);
        nameEl.classList.add('should-scroll');
      }
    }
  });
}

// Create a single tile in the volume mixer
function createMixerTile(id, name, volumeLevel, isMuted, volumeSvg, muteSvg) {
  const tile = document.createElement('div');
  tile.className = 'mixer-tile';
  
  const volPct = Math.round(volumeLevel * 100);
  
  tile.innerHTML = `
    <div class="mixer-tile-header">
      <div class="mixer-device-name-container">
        <span class="mixer-device-name" title="${name}">${name}</span>
      </div>
      <button class="btn-icon btn-mute-toggle no-drag" title="${isMuted ? 'Unmute' : 'Mute'}">
        ${isMuted ? muteSvg : volumeSvg}
      </button>
    </div>
    <div class="volume-container">
      <div class="volume-slider-block">
        <input type="range" class="slider-custom slider-volume no-drag" min="0" max="1" step="0.01" value="${volumeLevel}" style="--volume-val: ${volPct}%">
      </div>
      <span class="volume-percentage">${volPct}%</span>
    </div>
  `;

  const slider = tile.querySelector('.slider-volume');
  const pctLabel = tile.querySelector('.volume-percentage');
  const btnMute = tile.querySelector('.btn-mute-toggle');

  // Throttled volume set call
  const sendVolumeSet = throttle((level) => {
    window.cast.setVolume(id, level);
  }, 100);

  slider.addEventListener('input', (e) => {
    const val = parseFloat(e.target.value);
    const percent = Math.round(val * 100);
    pctLabel.textContent = `${percent}%`;
    slider.style.setProperty('--volume-val', `${percent}%`);
    sendVolumeSet(val);
  });

  btnMute.addEventListener('click', () => {
    const isNowMuted = !isMuted;
    const targetVolume = isNowMuted ? 0 : 0.5;
    window.cast.setVolume(id, targetVolume);
  });

  return tile;
}

// Local Time Interpolation loop
function tickInterpolation() {
  if (isScrubbingDeviceId) {
    // Skip ticking while scrubbing
    requestAnimationFrame(tickInterpolation);
    return;
  }

  activeSessions.forEach(session => {
    if (session.media && session.media.isPlaying) {
      const card = document.querySelector(`.stream-card[data-id="${session.id}"]`);
      if (!card) return;
      
      const timeline = card.querySelector('.slider-timeline');
      const lblCurrentTime = card.querySelector('.lbl-current-time');
      
      if (timeline && lblCurrentTime && session.id !== isScrubbingDeviceId) {
        const duration = session.media.duration || 0;
        const elapsed = (Date.now() - session.media.updatedAt) / 1000;
        let localTime = session.media.currentTime + elapsed;
        
        if (localTime > duration) {
          localTime = duration;
        }

        timeline.value = localTime;
        lblCurrentTime.textContent = formatTime(localTime);
        
        const percent = duration > 0 ? (localTime / duration) * 100 : 0;
        timeline.style.setProperty('--timeline-val', `${percent}%`);
      }
    }
  });

  requestAnimationFrame(tickInterpolation);
}

// Start interpolation loop
requestAnimationFrame(tickInterpolation);

// Request initial sessions on startup
window.cast.requestInitialSessions();

// Recalculate marquees on window resize
window.addEventListener('resize', debounce(() => {
  const streamsContainer = document.getElementById('streams-container');
  if (streamsContainer) {
    streamsContainer.querySelectorAll('.stream-card').forEach(card => {
      setupMarquee(card.querySelector('.track-title-container'), 'track-title');
      setupMarquee(card.querySelector('.track-artist-container'), 'track-artist');
      setupMarquee(card.querySelector('.device-name-container'), 'device-name-text');
    });
  }
}, 80));
