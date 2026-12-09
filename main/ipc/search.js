const db = require("../database");
const { handle } = require("../session");

function register() {
  // البحث العام في المصروفات والمقبوضات (يتطلب تسجيل الدخول والاتصال مثل بقية الأوامر)
  handle("searchAll", (e, query) =>
    db.searchAll(String(query ?? "").slice(0, 100)),
  );
}

module.exports = { register };
