window.MarhabCall = (function () {
  let socket = null;
  let currentUser = null;
  let pc = null;
  let localStream = null;
  let activePeerId = null;
  let pendingOffer = null;
  let activeCallType = 'audio';
  let isMuted = false;
  let isCamOff = false;

  const ICE_CONFIG = {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' }
    ]
  };

  const els = {
    overlay: () => document.getElementById('call-overlay'),
    typeBadge: () => document.getElementById('call-type-badge'),
    statusText: () => document.getElementById('call-status-text'),
    peerAvatar: () => document.getElementById('call-peer-avatar'),
    peerName: () => document.getElementById('call-peer-name'),
    avatarStage: () => document.getElementById('call-avatar-stage'),
    localVideo: () => document.getElementById('local-video'),
    remoteVideo: () => document.getElementById('remote-video'),
    incomingControls: () => document.getElementById('incoming-call-controls'),
    activeControls: () => document.getElementById('active-call-controls'),
    muteBtn: () => document.getElementById('mute-mic-btn'),
    camBtn: () => document.getElementById('toggle-cam-btn')
  };

  function init(socketInstance, user) {
    socket = socketInstance;
    currentUser = user;

    socket.on('call:incoming', ({ fromUser, offer, callType }) => {
      activePeerId = fromUser.id;
      pendingOffer = offer;
      activeCallType = callType || 'audio';

      showOverlay({
        peerName: fromUser.name,
        peerColor: fromUser.avatarColor,
        callType: activeCallType,
        status: 'مكالمة واردة...',
        incoming: true
      });
    });

    socket.on('call:answered', async ({ answer }) => {
      if (pc && answer) {
        await pc.setRemoteDescription(new RTCSessionDescription(answer));
        els.statusText().textContent = 'متصل الآن';
      }
    });

    socket.on('call:ice-candidate', async ({ candidate }) => {
      if (pc && candidate) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(candidate));
        } catch (err) {
          console.error('ICE error:', err);
        }
      }
    });

    socket.on('call:rejected', () => {
      els.statusText().textContent = 'تم رفض المكالمة';
      setTimeout(endLocalCall, 1200);
    });

    socket.on('call:unavailable', () => {
      els.statusText().textContent = 'المستخدم غير متصل حالياً';
      setTimeout(endLocalCall, 1500);
    });

    socket.on('call:ended', () => {
      els.statusText().textContent = 'انتهت المكالمة';
      setTimeout(endLocalCall, 900);
    });

    document.getElementById('accept-call-btn').onclick = acceptCall;
    document.getElementById('reject-call-btn').onclick = rejectCall;
    document.getElementById('hangup-call-btn').onclick = hangupCall;
    els.muteBtn().onclick = toggleMute;
    els.camBtn().onclick = toggleCamera;
  }

  function showOverlay({ peerName, peerColor, callType, status, incoming }) {
    els.overlay().hidden = false;
    els.typeBadge().textContent = callType === 'video' ? 'مكالمة فيديو' : 'مكالمة صوتية';
    els.statusText().textContent = status;
    els.peerName().textContent = peerName;
    els.peerAvatar().textContent = peerName.trim().charAt(0);
    if (peerColor) els.peerAvatar().style.backgroundColor = peerColor;

    els.incomingControls().hidden = !incoming;
    els.activeControls().hidden = incoming;
    els.camBtn().hidden = callType !== 'video';

    if (callType === 'video') {
      els.localVideo().hidden = false;
      els.remoteVideo().hidden = false;
      els.avatarStage().hidden = true;
    } else {
      els.localVideo().hidden = true;
      els.remoteVideo().hidden = true;
      els.avatarStage().hidden = false;
    }
  }

  async function setupPeerConnection(callType) {
    pc = new RTCPeerConnection(ICE_CONFIG);

    pc.onicecandidate = (event) => {
      if (event.candidate && activePeerId) {
        socket.emit('call:ice-candidate', {
          toUserId: activePeerId,
          candidate: event.candidate
        });
      }
    };

    pc.ontrack = (event) => {
      const [remoteStream] = event.streams;
      if (callType === 'video') {
        els.remoteVideo().srcObject = remoteStream;
      } else {
        const audio = new Audio();
        audio.srcObject = remoteStream;
        audio.play().catch(() => {});
      }
    };

    localStream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: callType === 'video'
    });

    if (callType === 'video') {
      els.localVideo().srcObject = localStream;
    }

    localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));
  }

  async function startCall(peer, callType = 'audio') {
    activePeerId = peer.id;
    activeCallType = callType;

    showOverlay({
      peerName: peer.name,
      peerColor: peer.avatarColor,
      callType,
      status: 'جاري الاتصال...',
      incoming: false
    });

    try {
      await setupPeerConnection(callType);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      socket.emit('call:offer', {
        toUserId: peer.id,
        fromUser: {
          id: currentUser.id,
          name: currentUser.name,
          avatarColor: currentUser.avatarColor
        },
        offer,
        callType
      });
    } catch (err) {
      console.error('Start call error:', err);
      els.statusText().textContent = 'تعذر الوصول إلى الميكروفون أو الكاميرا';
      setTimeout(endLocalCall, 1800);
    }
  }

  async function acceptCall() {
    els.incomingControls().hidden = true;
    els.activeControls().hidden = false;
    els.statusText().textContent = 'جاري التوصيل...';

    try {
      await setupPeerConnection(activeCallType);
      await pc.setRemoteDescription(new RTCSessionDescription(pendingOffer));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);

      socket.emit('call:answer', {
        toUserId: activePeerId,
        answer
      });
      els.statusText().textContent = 'متصل الآن';
    } catch (err) {
      console.error('Accept call error:', err);
      els.statusText().textContent = 'فشل تشغيل الصوت/الكاميرا';
      setTimeout(endLocalCall, 1500);
    }
  }

  function rejectCall() {
    if (activePeerId) {
      socket.emit('call:reject', { toUserId: activePeerId });
    }
    endLocalCall();
  }

  function hangupCall() {
    if (activePeerId) {
      socket.emit('call:hangup', { toUserId: activePeerId });
    }
    endLocalCall();
  }

  function toggleMute() {
    if (!localStream) return;
    isMuted = !isMuted;
    localStream.getAudioTracks().forEach((t) => (t.enabled = !isMuted));
    els.muteBtn().textContent = isMuted ? 'إلغاء الكتم' : 'كتم';
  }

  function toggleCamera() {
    if (!localStream) return;
    isCamOff = !isCamOff;
    localStream.getVideoTracks().forEach((t) => (t.enabled = !isCamOff));
    els.camBtn().textContent = isCamOff ? 'تشغيل الكاميرا' : 'كاميرا';
  }

  function endLocalCall() {
    if (pc) {
      pc.close();
      pc = null;
    }
    if (localStream) {
      localStream.getTracks().forEach((t) => t.stop());
      localStream = null;
    }
    activePeerId = null;
    pendingOffer = null;
    isMuted = false;
    isCamOff = false;
    els.muteBtn().textContent = 'كتم';
    els.camBtn().textContent = 'كاميرا';
    els.overlay().hidden = true;
  }

  return { init, startCall };
})();
