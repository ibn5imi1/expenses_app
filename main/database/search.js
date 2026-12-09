const { conn } = require('./connection');
const { EXPENSE_SELECT, LOAN_SELECT } = require('./queries');

// البحث العام (شريط البحث في الأعلى): يبحث في المصروفات والمقبوضات معاً
const LIMIT = 200;   // أقصى عدد نتائج لكل نوع

// توحيد الحروف العربية حتى يجد «اجور» كلمة «أجور» و«مدرسه» كلمة «مدرسة»
function normalize(text) {
    return String(text ?? '')
        .toLowerCase()
        .replace(/[ً-ٰٟـ]/g, '')   // التشكيل والتطويل
        .replace(/[أإآٱ]/g, 'ا')
        .replace(/ى/g, 'ي')
        .replace(/ة/g, 'ه')
        .replace(/ؤ/g, 'و')
        .replace(/ئ/g, 'ي')
        .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
        .replace(/,/g, '');                              // 25,000 = 25000
}

// تسجيل دالة التوحيد داخل SQLite مرة لكل اتصال (الاتصال يتغير بعد الاستيراد)
let registeredOn = null;
function ensureFunction() {
    if (registeredOn === conn.db) return;
    conn.db.function('ar_norm', { deterministic: true }, normalize);
    registeredOn = conn.db;
}

// يقسم النص إلى كلمات، وكل كلمة يجب أن تظهر في السجل (بحث «و» بين الكلمات)
function readTerms(query) {
    return normalize(query)
        .split(/\s+/)
        .map(t => t.trim())
        .filter(Boolean)
        .slice(0, 6)
        .map(t => `%${t.replace(/[\\%_]/g, c => `\\${c}`)}%`);
}

// الحقول التي يُبحث فيها لكل نوع
const EXPENSE_TEXT = `ar_norm(
    e.details || ' ' || e.note || ' ' || e.receipt_no || ' ' || d.name || ' ' ||
    IFNULL(s.name, '') || ' ' || IFNULL(t.name, '') || ' ' || e.date || ' ' ||
    CAST(e.amount AS TEXT) || ' ' || e.created_by || ' ' || IFNULL(e.updated_by, '')
)`;

const LOAN_TEXT = `ar_norm(
    t.name || ' ' || l.source || ' ' || l.date || ' ' ||
    CAST(l.amount AS TEXT) || ' ' || CAST(l.amount - l.carry_deduct AS TEXT) || ' ' ||
    l.created_by || ' ' || IFNULL(l.updated_by, '')
)`;

const whereAll = (text, count) =>
    Array.from({ length: count }, () => `${text} LIKE ? ESCAPE '\\'`).join(' AND ');

function searchAll(query) {
    const terms = readTerms(query);
    if (!terms.length) return { expenses: [], loans: [], expensesMore: false, loansMore: false };
    ensureFunction();

    const expenses = conn.db.prepare(
        `${EXPENSE_SELECT} WHERE ${whereAll(EXPENSE_TEXT, terms.length)}
         ORDER BY e.date DESC, e.id DESC LIMIT ${LIMIT + 1}`,
    ).all(...terms);

    const loans = conn.db.prepare(
        `${LOAN_SELECT} WHERE l.is_carry = 0 AND ${whereAll(LOAN_TEXT, terms.length)}
         ORDER BY l.date DESC, l.id DESC LIMIT ${LIMIT + 1}`,
    ).all(...terms);

    return {
        expenses: expenses.slice(0, LIMIT),
        loans: loans.slice(0, LIMIT),
        expensesMore: expenses.length > LIMIT,
        loansMore: loans.length > LIMIT,
    };
}

module.exports = { searchAll };
