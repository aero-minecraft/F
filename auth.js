import { supabase } from './supabase.js';

/*
  Logowanie po nicku i haśle, bez prawdziwego e-maila.
  Supabase wymaga adresu e-mail, więc z nicku robimy techniczny adres
  (gracz go nigdy nie widzi i nie dostaje na niego żadnych wiadomości).
  Jeśli przy rejestracji pojawi się błąd o nieprawidłowym adresie e-mail,
  zmień EMAIL_DOMAIN na inną domenę, np. 'gmail.com'.
*/
const EMAIL_DOMAIN = 'gmail.com';

async function sha256hex(text) {
    const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(d), b => b.toString(16).padStart(2, '0')).join('');
}

// ten sam nick (bez względu na wielkość liter) zawsze daje ten sam adres
async function nickToEmail(nick) {
    const h = await sha256hex('bhf|' + nick.trim().toLowerCase());
    return 'p' + h.slice(0, 30) + '@' + EMAIL_DOMAIN;
}

function prettyError(e) {
    console.error(e);
    const m = (e.message || '').toLowerCase();
    if (m.includes('already registered') || m.includes('already been registered')) return 'This name is already taken';
    if (m.includes('invalid login')) return 'Wrong name or password';
    if (m.includes('password')) return 'Password: at least 6 characters';
    if (m.includes('email')) return 'Technical error (email domain) - see the console';
    return e.message || 'Error';
}

// Chmura jest głównym źródłem statystyk. Lokalna kopia w przeglądarce to tylko podgląd
// dla gry: nadpisujemy ją tym, co jest w Supabase, plus wynikami, które jeszcze czekają
// w kolejce na wysłanie. Zmiana liczb w przeglądarce nie wpływa więc na chmurę.
function pendingSum(userId) {
    const sum = { g: 0, og: 0, w: 0, l: 0, tw: 0 };
    try {
        const q = JSON.parse(localStorage.getItem('bhf_q_' + userId) || '[]');
        q.forEach(d => { for (const f in sum) sum[f] += d[f] | 0; });
    } catch (e) {}
    return sum;
}

function mirror(st, userId) {
    const k = String(st.username).toLowerCase();
    const db = accDB();
    const u = db[k] || (db[k] = { name: st.username, salt: '', h: '', st: { g: 0, og: 0, w: 0, l: 0 } });
    const s = u.st = u.st || { g: 0, og: 0, w: 0, l: 0 };
    const p = pendingSum(userId);
    s.g = (st.goals | 0) + p.g;
    s.og = (st.own_goals | 0) + p.og;
    s.w = (st.wins | 0) + p.w;
    s.l = (st.losses | 0) + p.l;
    s.tw = (st.tournaments_won | 0) + p.tw;
    accSave(db);
    return k;
}

// pobiera świeże statystyki z chmury i odświeża lokalny podgląd
async function refreshStats() {
    try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return;
        const { data: st, error } = await supabase
            .from('player_stats')
            .select('*')
            .eq('user_id', user.id)
            .single();
        if (error || !st) return;
        if (ACC === String(st.username).toLowerCase()) mirror(st, user.id);
    } catch (e) {
        console.error(e);
    }
}

async function finishLogin(openScreen) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return false;
    const { data: st, error } = await supabase
        .from('player_stats')
        .select('*')
        .eq('user_id', user.id)
        .single();
    if (error || !st) {
        console.error(error);
        return false;
    }
    ACC = mirror(st, user.id);
    try { localStorage.setItem('bhf_acc_cur', ACC); } catch (e) {}
    try { accNick(NET ? (NET.host ? HS : NET.slot) : 0); } catch (e) {}
    if (openScreen) accm();
    flushQueue();
    return true;
}

let busy = false;

// podmieniamy funkcję z gry, która obsługuje przycisk "Log in" / "Create account"
window.accSubmit = async function () {
    if (busy) return;
    const n = ov.querySelector('#an');
    const p = ov.querySelector('#ap');
    const er = ov.querySelector('#ae');
    if (!n || !p) return;
    const E = t => { if (er) er.textContent = t; };
    const name = n.value.trim();
    const pw = p.value;

    if (!name) return E('Enter a name');
    if (!ACC_RE.test(name)) return E('Name: letters, numbers, space and _ only (max 20)');
    if (!pw) return E('Enter a password');
    if (pw.length < 6) return E('Password: at least 6 characters');

    busy = true;
    try {
        const email = await nickToEmail(name);
        if (AFK === 's') {
            const { data, error } = await supabase.auth.signUp({
                email,
                password: pw,
                options: { data: { username: name } }
            });
            if (error) return E(prettyError(error));
            if (!data.session) return E('Account created, but login failed. Turn off "Confirm email" in Supabase');
        } else {
            const { error } = await supabase.auth.signInWithPassword({ email, password: pw });
            if (error) return E(prettyError(error));
        }
        if (!(await finishLogin(true))) {
            await supabase.auth.signOut();
            E('Could not load your stats');
        }
    } catch (e) {
        console.error(e);
        E('Connection error, try again');
    } finally {
        busy = false;
    }
};

// W grze był tylko przycisk "Log in" (konta zakładał właściciel). Dodajemy "Create account".
const origAccm0 = window.accm0;
window.accm0 = function () {
    origAccm0();
    const lg = ov.querySelector('[data-a="lg"]');
    if (lg && !ov.querySelector('[data-a="reg"]')) {
        const b = document.createElement('button');
        b.dataset.a = 'reg';
        b.className = 'alt';
        b.style.cssText = lg.style.cssText;
        b.style.setProperty('background', '#d4d4d4', 'important');
        b.style.setProperty('color', '#222', 'important');
        b.style.setProperty('border-color', '#f0f0f0', 'important');
        b.textContent = 'Sign in';
        lg.insertAdjacentElement('afterend', b);
    }
};

document.addEventListener('click', e => {
    if (e.target.closest && e.target.closest('[data-a="reg"]')) {
        e.stopPropagation();
        accForm('s');
    }
}, true);

/* ===== Zapis statystyk do chmury =====
   Gra sama liczy statystyki lokalnie (accRec po meczu, accAdd po turnieju).
   Owijamy te funkcje: po ich wykonaniu liczymy, co przybyło, i wysyłamy
   do funkcji add_stats w Supabase. Gdy nie ma internetu, wynik czeka w kolejce. */

function statSnap() {
    const u = ACC && accDB()[ACC];
    const s = (u && u.st) || {};
    return { g: s.g | 0, og: s.og | 0, w: s.w | 0, l: s.l | 0, tw: s.tw | 0 };
}

let flushing = false;

async function flushQueue(attempt = 0) {
    if (flushing) return;
    flushing = true;
    try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) return;
        const key = 'bhf_q_' + session.user.id;
        const q = JSON.parse(localStorage.getItem(key) || '[]');
        let sent = false;
        while (q.length) {
            const d = q[0];
            const { error } = await supabase.rpc('add_stats', {
                p_goals: d.g | 0,
                p_own_goals: d.og | 0,
                p_win: d.w | 0,
                p_loss: d.l | 0,
                p_tournament: d.tw | 0,
                p_match: d.m | 0
            });
            if (error) {
                console.error('add_stats:', error);
                // wynik odrzucony jako nieprawidłowy: wyrzucamy go, żeby nie blokował kolejki
                if (String(error.message || '').includes('invalid values')) {
                    q.shift();
                    localStorage.setItem(key, JSON.stringify(q));
                    continue;
                }
                if (attempt < 5) setTimeout(() => flushQueue(attempt + 1), 4000);
                return;
            }
            q.shift();
            sent = true;
            localStorage.setItem(key, JSON.stringify(q));
        }
        if (sent) await refreshStats();
    } catch (e) {
        console.error(e);
    } finally {
        flushing = false;
    }
}

async function enqueue(d) {
    try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) return;
        const key = 'bhf_q_' + session.user.id;
        const q = JSON.parse(localStorage.getItem(key) || '[]');
        q.push(d);
        localStorage.setItem(key, JSON.stringify(q));
        flushQueue();
    } catch (e) {
        console.error(e);
    }
}

const clamp = (v, max) => Math.max(0, Math.min(max, v));

const origAccRec = window.accRec;
window.accRec = function (a, b) {
    const before = statSnap();
    origAccRec(a, b);
    const after = statSnap();
    const d = {
        g: clamp(after.g - before.g, 99),
        og: clamp(after.og - before.og, 30),
        w: clamp(after.w - before.w, 1),
        l: clamp(after.l - before.l, 1),
        tw: 0
    };
    d.m = (d.g || d.og || d.w || d.l) ? 1 : 0;
    if (d.m) enqueue(d);

    // Elo: mecze rankingowe 1v1, 2v2 i 3v3. Każdy zalogowany gracz zgłasza wynik z tym samym
    // numerem meczu. Serwer zmienia Elo, gdy w meczu jest co najmniej jedno konto w każdej
    // drużynie i zgłoszenia obu stron się zgadzają. Boty i goście są pomijani.
    try {
        if (ACC && RKM === 'r' && teams >= 1 && teams <= 3 && NET && NET.mid) {
            const me = NET.host ? HS : NET.slot;
            if (me != null) {
                const t = me % 2;
                reportMatch({ id: NET.mid, side: t, teams: teams, my: t ? b : a, opp: t ? a : b });
            }
        }
    } catch (e) {
        console.error(e);
    }
};

async function reportMatch(r, attempt = 0) {
    try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) return;
        const { error } = await supabase.rpc('report_match', {
            p_match: r.id,
            p_side: r.side,
            p_teams: r.teams,
            p_my: r.my,
            p_opp: r.opp
        });
        if (error) {
            console.error('report_match:', error);
            if (!String(error.message || '').includes('invalid values') && attempt < 4) {
                setTimeout(() => reportMatch(r, attempt + 1), 5000 * (attempt + 1));
            }
        } else {
            // gdy w meczu byli też boty lub goście, serwer czeka chwilę na resztę zgłoszeń
            setTimeout(() => finalizeMatch(r.id), 45000);
        }
    } catch (e) {
        console.error(e);
    }
}

async function finalizeMatch(id) {
    try {
        await supabase.rpc('finalize_match', { p_match: id });
    } catch (e) {
        console.error(e);
    }
}

const origAccAdd = window.accAdd;
window.accAdd = function (x) {
    const before = statSnap();
    origAccAdd(x);
    const after = statSnap();
    const d = {
        g: clamp(after.g - before.g, 99),
        og: 0, w: 0, l: 0,
        tw: clamp(after.tw - before.tw, 1),
        m: 0
    };
    if (d.g || d.tw) enqueue(d);
};

/* ===== Leaderboard (przycisk w menu głównym) ===== */
let lbTab = 'elo1';
let lbRows = null;

function lbRender() {
    const el = ov.querySelector('#rl');
    if (!el || scrn !== 30) return;
    ov.querySelectorAll('[data-a="lbT1"],[data-a="lbT2"]').forEach(b => {
        b.classList.toggle('on', (b.dataset.a === 'lbT2') === (lbTab === 'elo2'));
    });
    if (!lbRows) return;
    if (!lbRows.length) {
        el.innerHTML = '<div class="empty">No players yet</div>';
        return;
    }
    const rows = lbRows.slice().sort((x, y) => (y[lbTab] | 0) - (x[lbTab] | 0));
    el.innerHTML = rows.map((r, i) => {
        const me = ACC && String(r.username).toLowerCase() === ACC;
        return '<div class="rm"' + (me ? ' style="border:2px solid #ffd54a"' : '') + '>'
            + '<span class="ct" style="min-width:2.2em;text-align:left">#' + (i + 1) + '</span>'
            + '<span class="nm">' + esc(r.username)
            + '<small style="display:block;opacity:.65;font-size:.7em">Goals ' + (r.goals | 0)
            + ' · Wins ' + (r.wins | 0) + ' · Losses ' + (r.losses | 0) + '</small></span>'
            + '<span class="bd">' + (r[lbTab] | 0) + '</span></div>';
    }).join('');
}

window.lbOpen = async function () {
    scrn = 30;
    msh('<div class="rbx rtall"><h2>Leaderboard</h2><div class="seg sm" style="margin-bottom:10px">'
        + '<button data-a="lbT1" class="on">Elo Glory</button><button data-a="lbT2">Elo Apex</button></div>'
        + '<div id="rl"><div class="empty">Loading…</div></div></div>' + BACK);
    lbRender();
    try {
        const { data, error } = await supabase.rpc('get_leaderboard');
        if (error) throw error;
        lbRows = data || [];
        lbRender();
    } catch (e) {
        console.error(e);
        const el = ov.querySelector('#rl');
        if (el && scrn === 30) el.innerHTML = '<div class="empty">Could not load the leaderboard</div>';
    }
};

document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-a="lbT1"],[data-a="lbT2"]');
    if (!b) return;
    e.stopPropagation();
    lbTab = b.dataset.a === 'lbT2' ? 'elo2' : 'elo1';
    lbRender();
}, true);

// wylogowanie w grze ma wylogować też z Supabase
document.addEventListener('click', e => {
    if (e.target.closest && e.target.closest('[data-a="lo"]')) {
        supabase.auth.signOut();
    }
}, true);

// po otwarciu gry: jeśli sesja z Supabase jest ważna, zalogowany zostaje, a jeśli nie, gra pokazuje brak konta
(async () => {
    try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session) {
            await finishLogin(false);
        } else if (ACC) {
            ACC = null;
            try { localStorage.removeItem('bhf_acc_cur'); } catch (e) {}
        }
    } catch (e) {
        console.error(e);
    }
})();
