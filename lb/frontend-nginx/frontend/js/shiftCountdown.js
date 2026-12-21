(function initShiftCountdownUtils(root) {
  function getShiftRemainingMs(endDateValue, nowValue = new Date()) {
    const endDate = new Date(endDateValue);
    const now = new Date(nowValue);

    if (Number.isNaN(endDate.getTime()) || Number.isNaN(now.getTime())) {
      return null;
    }

    return Math.max(0, endDate.getTime() - now.getTime());
  }

  function formatShiftCountdown(remainingMs) {
    if (remainingMs === null || Number.isNaN(Number(remainingMs))) {
      return '--:--:--';
    }

    const totalSeconds = Math.max(0, Math.floor(Number(remainingMs) / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const pad = (value) => String(value).padStart(2, '0');

    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }

  const api = {
    getShiftRemainingMs,
    formatShiftCountdown
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }

  root.shiftCountdownUtils = api;
})(typeof window !== 'undefined' ? window : globalThis);
