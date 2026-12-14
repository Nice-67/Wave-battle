/* ตัดโจทย์ซ้ำและโจทย์ที่รูปแบบผิดออกจากคลัง (ต้องโหลดหลังไฟล์โจทย์ทั้งหมด และก่อน game.js) */
(function () {
  ['wave', 'sound'].forEach(function (mode) {
    ['normal', 'special'].forEach(function (key) {
      var list = (QUESTIONS[mode] && QUESTIONS[mode][key]) || [];
      var seen = {};
      var clean = list.filter(function (item) {
        if (!item || typeof item.q !== 'string' || !Array.isArray(item.c) || item.c.length !== 4) return false;
        var k = item.q.trim();
        if (seen[k]) return false;
        seen[k] = true;
        return true;
      });
      QUESTIONS[mode][key] = clean;
      console.log('คลังโจทย์ ' + mode + '/' + key + ': ' + clean.length + ' ข้อ (ตัดออก ' + (list.length - clean.length) + ' ข้อ)');
    });
  });
})();
