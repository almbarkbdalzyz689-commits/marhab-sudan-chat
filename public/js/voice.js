window.MarhabVoice = (function () {
  let mediaRecorder = null;
  let audioChunks = [];
  let stream = null;
  let startTime = 0;
  let timerInterval = null;
  let isCancelled = false;

  function formatDuration(ms) {
    const totalSec = Math.floor(ms / 1000);
    const min = String(Math.floor(totalSec / 60)).padStart(2, '0');
    const sec = String(totalSec % 60).padStart(2, '0');
    return `${min}:${sec}`;
  }

  async function start(onTick) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('المتصفح لا يدعم تسجيل الصوت');
    }

    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    audioChunks = [];
    isCancelled = false;

    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : 'audio/webm';

    mediaRecorder = new MediaRecorder(stream, { mimeType });
    mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        audioChunks.push(e.data);
      }
    };

    startTime = Date.now();
    mediaRecorder.start();

    timerInterval = setInterval(() => {
      if (typeof onTick === 'function') {
        onTick(formatDuration(Date.now() - startTime));
      }
    }, 300);
  }

  function stop() {
    return new Promise((resolve) => {
      clearInterval(timerInterval);
      if (!mediaRecorder || mediaRecorder.state === 'inactive') {
        cleanupStream();
        resolve(null);
        return;
      }

      const duration = formatDuration(Date.now() - startTime);
      mediaRecorder.onstop = () => {
        cleanupStream();
        if (isCancelled || audioChunks.length === 0) {
          resolve(null);
          return;
        }
        const blob = new Blob(audioChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
        const reader = new FileReader();
        reader.onloadend = () => {
          resolve({ dataUrl: reader.result, duration });
        };
        reader.readAsDataURL(blob);
      };

      mediaRecorder.stop();
    });
  }

  function cancel() {
    isCancelled = true;
    clearInterval(timerInterval);
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      mediaRecorder.stop();
    } else {
      cleanupStream();
    }
  }

  function cleanupStream() {
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
  }

  return { start, stop, cancel };
})();
