// البحث العام: شريط البحث في الأعلى، والنتائج في نافذة كبيرة (المصروفات والمقبوضات)
(() => {
    const navInput = $('nav-search-input');
    const overlay = $('search-overlay');
    const input = $('search-input');
    const spinner = $('search-spinner');
    const closeBtn = $('search-close');
    const message = $('search-message');
    const tabs = document.querySelectorAll('.search-tab');

    const sections = {
        expenses: {
            box: $('search-expenses'), body: $('search-expenses-body'),
            total: $('search-expenses-total'), more: $('search-expenses-more'),
            count: $('search-count-expenses'),
        },
        loans: {
            box: $('search-loans'), body: $('search-loans-body'),
            total: $('search-loans-total'), more: $('search-loans-more'),
            count: $('search-count-loans'),
        },
    };
    const countAll = $('search-count-all');

    const DEBOUNCE_MS = 250;
    let timer = null;
    let requestNo = 0;        // لتجاهل الردود القديمة إذا كتب المستخدم بسرعة
    let activeTab = 'all';
    let lastResult = null;
    let lastQuery = '';

    /* ---------- تمييز الكلمة المطابقة داخل النص ---------- */
    // نفس توحيد الحروف المستخدم في قاعدة البيانات، حتى يُميَّز «أجور» عند كتابة «اجور»
    const VARIANTS = {
        'ا': '[اأإآٱ]', 'ي': '[يىئ]', 'ه': '[هة]', 'و': '[وؤ]',
    };
    const TASHKEEL = '[\\u064B-\\u065F\\u0670\\u0640]*';
    const escapeRe = c => c.replace(/[.*+?^${}()|[\]\\\/-]/g, '\\$&');

    function normalizeTerm(text) {
        return text
            .toLowerCase()
            .replace(/[ً-ٰٟـ]/g, '')
            .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
            .replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
            .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
            .replace(/,/g, '');
    }

    function buildHighlighter(query) {
        const terms = normalizeTerm(query).split(/\s+/).filter(Boolean);
        if (!terms.length) return null;
        const parts = terms.map(term => [...term].map(c => {
            if (VARIANTS[c]) return VARIANTS[c];
            if (/\d/.test(c)) return `[${c}${'٠١٢٣٤٥٦٧٨٩'[c]}],?`;   // المبالغ تظهر بفواصل 25,000
            return escapeRe(c);
        }).join(TASHKEEL));
        // الأطول أولاً حتى لا تقطع الكلمة القصيرة تمييز الطويلة
        parts.sort((a, b) => b.length - a.length);
        return new RegExp(`(${parts.join('|')})`, 'gi');
    }

    // يكتب النص في العنصر مع <mark> حول المطابقات (بدون innerHTML لحماية الصفحة)
    function writeHighlighted(el, text, re) {
        text = String(text ?? '');
        el.textContent = '';
        if (!re || !text) { el.textContent = text; return; }
        let last = 0;
        for (const m of text.matchAll(re)) {
            if (!m[0]) continue;
            if (m.index > last) el.appendChild(document.createTextNode(text.slice(last, m.index)));
            const mark = document.createElement('mark');
            mark.textContent = m[0];
            el.appendChild(mark);
            last = m.index + m[0].length;
        }
        if (last < text.length) el.appendChild(document.createTextNode(text.slice(last)));
    }

    function cell(text, re, className) {
        const td = document.createElement('td');
        if (className) td.className = className;
        writeHighlighted(td, text, re);
        return td;
    }

    function tagCell(name, kind, re) {
        if (!name) return createCell('—', 'tag-cell');
        const td = document.createElement('td');
        td.className = 'tag-cell';
        const tag = document.createElement('span');
        tag.className = `tag tag-${kind}`;
        writeHighlighted(tag, name, re);
        td.appendChild(tag);
        return td;
    }

    function dateCell(iso, re) {
        const td = document.createElement('td');
        td.className = 'date-cell';
        const bdi = document.createElement('bdi');
        writeHighlighted(bdi, formatDate(iso), re);
        td.appendChild(bdi);
        return td;
    }

    /* ---------- رسم النتائج ---------- */
    function expenseRow(e, re) {
        const tr = document.createElement('tr');
        tr.title = `${auditTitle(e)}\n\nاضغط لفتح المصروف للتعديل`;
        tr.appendChild(cell(e.receipt_no || '—', re));
        tr.appendChild(cell(formatMoney(e.amount), re, 'num-cell'));
        tr.appendChild(cell(formatMoney(e.paid), re, 'num-cell'));
        tr.appendChild(cell(formatMoney(e.remaining), re, e.remaining > 0 ? 'num-cell negative' : 'num-cell'));
        tr.appendChild(dateCell(e.date, re));
        tr.appendChild(cell(e.details, re, 'details-cell'));
        tr.appendChild(cell(e.note, re));
        tr.appendChild(cell(e.destination, re));
        tr.appendChild(tagCell(e.spender, 'spender', re));
        tr.appendChild(tagCell(e.source, 'source', re));
        tr.appendChild(cell(accountantOf(e), re));
        tr.addEventListener('click', () => openForEdit('expenses', e));
        return tr;
    }

    function loanRow(l, re) {
        const tr = document.createElement('tr');
        tr.title = `${auditTitle(l)}\n\nاضغط لفتح المقبوض للتعديل`;
        tr.appendChild(cell(formatMoney(l.amount), re, 'num-cell'));
        tr.appendChild(dateCell(l.date, re));
        tr.appendChild(tagCell(l.source, 'source', re));
        tr.appendChild(cell(accountantOf(l), re));
        tr.addEventListener('click', () => openForEdit('loans', l));
        return tr;
    }

    function showMessage(text) {
        message.textContent = text;
        message.classList.remove('hidden');
    }

    function setCounts(expenses, loans) {
        sections.expenses.count.textContent = expenses;
        sections.loans.count.textContent = loans;
        countAll.textContent = expenses + loans;
    }

    function render() {
        const result = lastResult;
        Object.values(sections).forEach(s => { s.box.classList.add('hidden'); s.body.innerHTML = ''; });

        if (!result) {
            setCounts(0, 0);
            return showMessage('اكتب كلمة للبحث في كل المصروفات والمقبوضات');
        }

        const { expenses, loans } = result;
        setCounts(expenses.length, loans.length);
        const re = buildHighlighter(lastQuery);

        const showExpenses = activeTab !== 'loans' && expenses.length > 0;
        const showLoans = activeTab !== 'expenses' && loans.length > 0;

        if (showExpenses) {
            const s = sections.expenses;
            expenses.forEach(e => s.body.appendChild(expenseRow(e, re)));
            const total = round2(expenses.reduce((sum, e) => sum + e.amount, 0));
            const paid = round2(expenses.reduce((sum, e) => sum + e.cash_out, 0));
            s.total.textContent = `العدد: ${expenses.length} · المجموع الكلي: ${formatMoney(total)} · المصروف نقداً: ${formatMoney(paid)}`;
            s.more.classList.toggle('hidden', !result.expensesMore);
            s.box.classList.remove('hidden');
        }
        if (showLoans) {
            const s = sections.loans;
            loans.forEach(l => s.body.appendChild(loanRow(l, re)));
            const total = round2(loans.reduce((sum, l) => sum + l.amount, 0));
            s.total.textContent = `العدد: ${loans.length} · المجموع: ${formatMoney(total)}`;
            s.more.classList.toggle('hidden', !result.loansMore);
            s.box.classList.remove('hidden');
        }

        if (showExpenses || showLoans) message.classList.add('hidden');
        else showMessage(`لا توجد نتائج لـ «${lastQuery}»`);
    }

    /* ---------- البحث ---------- */
    async function runSearch() {
        const query = input.value.trim();
        const myNo = ++requestNo;

        if (!query) {
            lastQuery = '';
            lastResult = null;
            spinner.classList.add('hidden');
            return render();
        }

        spinner.classList.remove('hidden');
        try {
            const result = await window.api.searchAll(query);
            if (myNo !== requestNo) return;   // وصل رد أحدث منه
            lastQuery = query;
            lastResult = result;
            render();
        } catch (err) {
            if (myNo !== requestNo) return;
            console.error(err);
            lastResult = null;
            Object.values(sections).forEach(s => s.box.classList.add('hidden'));
            showMessage(`تعذر البحث: ${cleanError(err)}`);
        } finally {
            if (myNo === requestNo) spinner.classList.add('hidden');
        }
    }

    function scheduleSearch() {
        clearTimeout(timer);
        timer = setTimeout(runSearch, DEBOUNCE_MS);
    }

    /* ---------- فتح وإغلاق النافذة ---------- */
    const isOpen = () => !overlay.classList.contains('hidden');

    function open(initialText = null) {
        if (!App.user) return;
        if (initialText !== null) input.value = initialText;
        overlay.classList.remove('hidden');
        document.body.classList.add('search-open');
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
        // نعيد البحث عند كل فتح حتى تظهر آخر التعديلات
        if (input.value.trim()) runSearch();
        else render();
    }

    function close() {
        clearTimeout(timer);
        overlay.classList.add('hidden');
        document.body.classList.remove('search-open');
        navInput.value = '';
    }

    // الضغط على نتيجة: ننتقل لصفحتها ونفتح السجل للتعديل
    function openForEdit(pageName, row) {
        close();
        // الضغط على رابط الصفحة نفسه يغلق شاشة البداية إن كانت ظاهرة
        const link = document.querySelector(`.nav-link[data-page="${pageName}"]`);
        if (link) link.click();
        else App.showPage(pageName);
        const page = App.pages[pageName];
        if (page && page.startEdit) page.startEdit(row);
    }

    /* ---------- الأحداث ---------- */
    // الكتابة في شريط البحث تفتح النافذة وتنقل النص إليها
    navInput.addEventListener('input', () => {
        const text = navInput.value;
        if (!text.trim()) return;
        navInput.value = '';
        open(text);
        scheduleSearch();
    });

    navInput.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); open(); }
    });

    // الضغط على الشريط مع وجود بحث سابق يعرض نتائجه
    navInput.addEventListener('click', () => { if (input.value.trim()) open(); });

    input.addEventListener('input', scheduleSearch);
    input.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); clearTimeout(timer); runSearch(); }
    });

    closeBtn.addEventListener('click', close);
    overlay.addEventListener('mousedown', e => { if (e.target === overlay) close(); });

    tabs.forEach(tab => tab.addEventListener('click', () => {
        activeTab = tab.dataset.tab;
        tabs.forEach(t => t.classList.toggle('active', t === tab));
        render();
        input.focus();
    }));

    // Ctrl+F أو Ctrl+K يفتح البحث، و Esc يغلقه
    document.addEventListener('keydown', e => {
        const key = e.key.toLowerCase();
        if ((e.ctrlKey || e.metaKey) && (key === 'f' || key === 'k' || e.code === 'KeyF' || e.code === 'KeyK')) {
            if (!App.user) return;
            e.preventDefault();
            if (!isOpen()) navInput.click();   // يغلق شاشة البداية أيضاً
            open();
            input.select();
        } else if (e.key === 'Escape' && isOpen()) {
            e.preventDefault();
            close();
        }
    });

    App.search = { open, close };
})();
