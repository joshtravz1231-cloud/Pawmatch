(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // Database status -> label shown to admins ("Received" is shown as "Pending").
  const STATUS = {
    "Received": { label: "Pending", cls: "pending" },
    "Under Review": { label: "Under Review", cls: "review" },
    "Approved": { label: "Approved", cls: "approved" },
    "Rejected": { label: "Rejected", cls: "rejected" }
  };
  const badge = s => { const m = STATUS[s] || { label: s, cls: "pending" }; return `<span class="badge ${m.cls}">${esc(m.label)}</span>`; };
  const petBadge = s => `<span class="badge ${s === "Adopted" ? "adopted" : "available"}">${esc(s)}</span>`;
  const fmtDate = v => { const d = new Date(v); return isNaN(d) ? "—" : d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }); };

  let toastTimer;
  function toast(message) {
    const el = $("#toast");
    el.textContent = message;
    el.classList.add("visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("visible"), 2600);
  }

  async function api(path, options = {}) {
    const res = await fetch(path, {
      credentials: "same-origin",
      ...options,
      headers: { "Content-Type": "application/json", ...(options.headers || {}) }
    });
    let data = null;
    try { data = await res.json(); } catch {}
    if (res.status === 401) { location.replace("index.html?auth=login"); throw new Error("Please log in as an administrator."); }
    if (!res.ok) throw new Error((data && data.error) || "Something went wrong.");
    return data;
  }
  const loadPets = () => api("/api/admin/pets");
  const loadApps = () => api("/api/admin/applications");

  const NAV = [
    ["dashboard", "admin-dashboard.html", "Dashboard"],
    ["pets", "manage-pets.html", "Manage Pets"],
    ["applications", "applications.html", "Applications"],
    ["reports", "reports.html", "Reports"]
  ];
  function renderSidebar(user) {
    const page = document.body.dataset.page;
    $("#sidebar").innerHTML = `<a class="logo" href="admin-dashboard.html">🐾 PawMatch</a>
      <nav aria-label="Admin navigation">${NAV.map(([key, href, label]) => `<a href="${href}" class="${key === page ? "active" : ""}">${label}</a>`).join("")}</nav>
      <div class="sidebar-footer"><div class="sidebar-user">Signed in as ${esc(user.displayName)}</div><a href="index.html">← Public site</a><button class="nav-btn" id="logoutBtn">Logout</button></div>`;
    $("#logoutBtn").addEventListener("click", async () => {
      try { await fetch("/api/logout", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }); } catch {}
      location.href = "index.html";
    });
  }

  // Modals
  const openModal = id => $("#" + id).classList.add("open");
  const closeModal = id => $("#" + id).classList.remove("open");
  document.addEventListener("click", e => {
    if (e.target.matches(".modal")) e.target.classList.remove("open");
    if (e.target.closest("[data-close]")) e.target.closest(".modal").classList.remove("open");
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape") document.querySelectorAll(".modal.open").forEach(m => m.classList.remove("open")); });

  const countBy = (list, fn) => list.filter(fn).length;
  const setText = (id, value) => { const el = $("#" + id); if (el) el.textContent = value; };

  /* ---------- Dashboard ---------- */
  async function dashboard() {
    const [pets, apps] = await Promise.all([loadPets(), loadApps()]);
    setText("totalPets", pets.length);
    setText("availablePets", countBy(pets, p => p.status === "Available"));
    setText("adoptedPets", countBy(pets, p => p.status === "Adopted"));
    setText("pendingApps", countBy(apps, a => a.status === "Received"));
    setText("approvedApps", countBy(apps, a => a.status === "Approved"));
    setText("rejectedApps", countBy(apps, a => a.status === "Rejected"));

    $("#recentApps").innerHTML = apps.length ? apps.slice(0, 5).map(a => `<tr>
      <td>${esc(a.reference)}</td><td>${esc(a.name)}</td><td>${esc(a.petName)}</td><td>${badge(a.status)}</td>
      <td><a href="applications.html?ref=${encodeURIComponent(a.reference)}"><button class="btn view">View</button></a></td></tr>`).join("")
      : `<tr><td colspan="5" class="empty">No applications yet.</td></tr>`;

    const events = [
      ...apps.map(a => ({ t: a.createdAt, text: `${a.name} applied to adopt ${a.petName}` })),
      ...pets.map(p => ({ t: p.createdAt, text: `Pet “${p.name}” added` }))
    ].sort((a, b) => b.t.localeCompare(a.t)).slice(0, 6);
    $("#activityList").innerHTML = events.length
      ? events.map(ev => `<li>${esc(ev.text)}<small>${fmtDate(ev.t)}</small></li>`).join("")
      : "<li>No activity yet.</li>";
  }

  /* ---------- Applications ---------- */
  async function applications() {
    let apps = await loadApps();
    let filter = "All", query = "";

    function stats() {
      setText("statTotal", apps.length);
      setText("statPending", countBy(apps, a => a.status === "Received"));
      setText("statReview", countBy(apps, a => a.status === "Under Review"));
      setText("statApproved", countBy(apps, a => a.status === "Approved"));
      setText("statRejected", countBy(apps, a => a.status === "Rejected"));
    }
    function render() {
      stats();
      const q = query.toLowerCase();
      const list = apps.filter(a => (filter === "All" || a.status === filter) &&
        (!q || `${a.reference} ${a.name} ${a.email} ${a.petName}`.toLowerCase().includes(q)));
      $("#appRows").innerHTML = list.length ? list.map(a => {
        const ref = esc(a.reference);
        return `<tr><td>${ref}</td><td>${esc(a.name)}</td><td>${esc(a.petName)}</td><td>${fmtDate(a.createdAt)}</td><td>${badge(a.status)}</td>
          <td class="actions"><button class="btn view" data-action="view" data-ref="${ref}">View</button>
          ${a.status === "Received" ? `<button class="btn review" data-action="Under Review" data-ref="${ref}">Review</button>` : ""}
          ${a.status !== "Approved" ? `<button class="btn approve" data-action="Approved" data-ref="${ref}">Approve</button>` : ""}
          ${a.status !== "Rejected" ? `<button class="btn reject" data-action="Rejected" data-ref="${ref}">Reject</button>` : ""}</td></tr>`;
      }).join("") : `<tr><td colspan="6" class="empty">No applications found.</td></tr>`;
    }
    async function setStatus(ref, status) {
      if (status === "Rejected" && !confirm("Reject this application?")) return;
      if (status === "Approved" && !confirm("Approve this application? The pet will be marked as Adopted and removed from the public site.")) return;
      try {
        await api(`/api/admin/applications/${encodeURIComponent(ref)}`, { method: "PATCH", body: JSON.stringify({ status }) });
        apps.find(a => a.reference === ref).status = status;
        toast(`${ref} marked ${STATUS[status].label}`);
        render();
        if ($("#appModal").classList.contains("open")) showApp(ref);
      } catch (err) { toast(err.message); }
    }
    function showApp(ref) {
      const a = apps.find(x => x.reference === ref);
      if (!a) return;
      $("#appRef").textContent = a.reference;
      $("#appModalBody").innerHTML = `<dl class="detail-grid">
        <dt>Status</dt><dd>${badge(a.status)}</dd>
        <dt>Applicant</dt><dd>${esc(a.name)}</dd>
        <dt>Email</dt><dd><a href="mailto:${esc(a.email)}">${esc(a.email)}</a></dd>
        <dt>Phone</dt><dd>${esc(a.phone) || "—"}</dd>
        <dt>Home</dt><dd>${esc(a.home) || "—"}</dd>
        <dt>Pet</dt><dd>${esc(a.petName)}</dd>
        <dt>Submitted</dt><dd>${fmtDate(a.createdAt)}</dd>
        <dt>Note</dt><dd>${esc(a.note) || "—"}</dd></dl>`;
      const r = esc(a.reference);
      $("#appModalActions").innerHTML =
        (a.status !== "Under Review" ? `<button class="btn review" data-action="Under Review" data-ref="${r}">Mark under review</button>` : "") +
        (a.status !== "Approved" ? `<button class="btn approve" data-action="Approved" data-ref="${r}">Approve</button>` : "") +
        (a.status !== "Rejected" ? `<button class="btn reject" data-action="Rejected" data-ref="${r}">Reject</button>` : "") +
        `<button class="btn" data-close>Close</button>`;
      openModal("appModal");
    }
    document.addEventListener("click", e => {
      const btn = e.target.closest("[data-action]");
      if (!btn) return;
      if (btn.dataset.action === "view") showApp(btn.dataset.ref);
      else setStatus(btn.dataset.ref, btn.dataset.action);
    });
    $("#appSearch").addEventListener("input", e => { query = e.target.value.trim(); render(); });
    document.querySelectorAll(".filter").forEach(b => b.addEventListener("click", () => {
      document.querySelectorAll(".filter").forEach(x => x.classList.toggle("active", x === b));
      filter = b.dataset.status; render();
    }));
    render();
    const ref = new URLSearchParams(location.search).get("ref");
    if (ref) showApp(ref);
  }

  /* ---------- Manage pets ---------- */
  async function managePets() {
    let pets = [];
    const ageLabel = age => {
      if (age < 1) { const m = Math.max(1, Math.round(age * 12)); return `${m} month${m === 1 ? "" : "s"}`; }
      return `${age} year${age === 1 ? "" : "s"}`;
    };
    const summarize = story => { const s = story.trim().replace(/\s+/g, " "); return s.length > 140 ? s.slice(0, 137) + "…" : s; };

    function render() {
      const q = $("#search").value.trim().toLowerCase();
      const list = pets.filter(p => !q || `${p.name} ${p.breed} ${p.species}`.toLowerCase().includes(q));
      $("#petTable").innerHTML = list.length ? list.map(p => `<tr>
        <td><img src="${esc(p.image)}" class="pet-img" alt="" onerror="this.style.visibility='hidden'"></td>
        <td>${esc(p.name)}</td><td>${esc(p.species)}</td><td>${esc(p.breed)}</td><td>${esc(p.ageLabel)}</td><td>${petBadge(p.status)}</td>
        <td class="actions">${p.status === "Available" ? `<a href="index.html?pet=${encodeURIComponent(p.id)}" target="_blank" rel="noopener"><button class="btn view">View</button></a>` : ""}
        <button class="btn edit" data-edit="${esc(p.id)}">Edit</button>
        <button class="btn delete" data-delete="${esc(p.id)}">Delete</button></td></tr>`).join("")
        : `<tr><td colspan="7" class="empty">${pets.length ? "No pets match your search." : "No pets yet. Click “Add New Pet” to list one."}</td></tr>`;
    }
    function openForm(p) {
      const f = $("#petForm");
      f.reset();
      $("#petModalTitle").textContent = p ? `Edit ${p.name}` : "Add New Pet";
      const v = p ? { petId: p.id, name: p.name, species: p.species, breed: p.breed, age: p.age, sex: p.sex, size: p.size,
        temperament: p.temperament, tag: p.tag, image: p.image, story: p.story, status: p.status } : { petId: "" };
      Object.entries(v).forEach(([k, val]) => { f.elements[k].value = val; });
      openModal("petModal");
    }
    async function save(e) {
      e.preventDefault();
      const f = e.target, d = Object.fromEntries(new FormData(f)), age = Number(d.age);
      const payload = {
        name: d.name.trim(), species: d.species, breed: d.breed.trim(), age, ageLabel: ageLabel(age),
        sex: d.sex, size: d.size, temperament: d.temperament.trim(), tag: d.tag.trim() || "New arrival",
        image: d.image.trim(), summary: summarize(d.story), story: d.story.trim(), status: d.status
      };
      const button = f.querySelector('[type="submit"]');
      button.disabled = true;
      try {
        await api(d.petId ? `/api/pets/${encodeURIComponent(d.petId)}` : "/api/pets", { method: d.petId ? "PUT" : "POST", body: JSON.stringify(payload) });
        pets = await loadPets();
        closeModal("petModal");
        render();
        toast(d.petId ? "Pet updated" : "Pet added");
      } catch (err) { toast(err.message); }
      button.disabled = false;
    }
    $("#addPetBtn").addEventListener("click", () => openForm(null));
    $("#petForm").addEventListener("submit", save);
    $("#search").addEventListener("input", render);
    $("#petTable").addEventListener("click", async e => {
      const edit = e.target.closest("[data-edit]"), del = e.target.closest("[data-delete]");
      if (edit) openForm(pets.find(p => p.id === edit.dataset.edit));
      if (del) {
        const p = pets.find(x => x.id === del.dataset.delete);
        if (!confirm(`Delete ${p.name}? This can't be undone.`)) return;
        try { await api(`/api/pets/${encodeURIComponent(p.id)}`, { method: "DELETE" }); pets = pets.filter(x => x.id !== p.id); render(); toast(`${p.name} deleted`); }
        catch (err) { toast(err.message); }
      }
    });
    pets = await loadPets();
    render();
  }

  /* ---------- Reports ---------- */
  async function reports() {
    const [pets, apps] = await Promise.all([loadPets(), loadApps()]);
    const n = s => countBy(apps, a => a.status === s);
    setText("rTotal", apps.length);
    setText("rApproved", n("Approved"));
    setText("rRejected", n("Rejected"));
    setText("rPending", n("Received"));
    setText("rReview", n("Under Review"));
    setText("rAdopted", countBy(pets, p => p.status === "Adopted"));
    setText("rAvailable", countBy(pets, p => p.status === "Available"));

    const now = new Date(), months = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.push({ key: `${d.getFullYear()}-${d.getMonth()}`, label: d.toLocaleString(undefined, { month: "short", year: "2-digit" }), count: 0 });
    }
    apps.forEach(a => { const d = new Date(a.createdAt), m = months.find(x => x.key === `${d.getFullYear()}-${d.getMonth()}`); if (m) m.count++; });

    if (window.Chart) {
      new Chart($("#adoptionChart"), {
        type: "bar",
        data: { labels: months.map(m => m.label), datasets: [{ label: "Applications", data: months.map(m => m.count), backgroundColor: "#B7D894" }] },
        options: { scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } }
      });
      new Chart($("#statusChart"), {
        type: "doughnut",
        data: { labels: ["Approved", "Pending", "Under Review", "Rejected"],
          datasets: [{ data: [n("Approved"), n("Received"), n("Under Review"), n("Rejected")], backgroundColor: ["#B7D894", "#D5E8E6", "#8FB8E8", "#DC3545"] }] }
      });
    } else toast("Charts could not load (Chart.js needs an internet connection).");

    $("#exportBtn").addEventListener("click", () => {
      const cell = v => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
      const rows = [["Reference", "Applicant", "Email", "Phone", "Home", "Pet", "Status", "Submitted"],
        ...apps.map(a => [a.reference, a.name, a.email, a.phone, a.home, a.petName, STATUS[a.status]?.label || a.status, a.createdAt])];
      const blob = new Blob([rows.map(r => r.map(cell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `pawmatch-applications-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      URL.revokeObjectURL(link.href);
    });
  }

  const pages = { dashboard, applications, pets: managePets, reports };

  async function init() {
    let user = null;
    try { user = (await (await fetch("/api/me", { credentials: "same-origin" })).json()).user; } catch {}
    if (!user || user.role !== "admin") { location.replace("index.html?auth=login"); return; }
    renderSidebar(user);
    setText("adminName", user.displayName);
    try { await pages[document.body.dataset.page](); } catch (err) { toast(err.message); }
  }
  init();
})();
