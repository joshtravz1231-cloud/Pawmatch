const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[char]));

function getApplications() {
  try {
    return JSON.parse(localStorage.getItem("pawmatch-applications") || "[]");
  } catch {
    return [];
  }
}

function displayDate(value) {
  if (!value) return "Just now";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Just now" : date.toLocaleDateString(undefined, {
    month: "short", day: "numeric", year: "numeric"
  });
}

async function renderConfirmation() {
  const reference = new URLSearchParams(location.search).get("reference");
  const application = getApplications().find(item => item.reference === reference);
  let pet;
  if (application) {
    try {
      const response = await fetch("/api/pets");
      if (response.ok) {
        const pets = await response.json();
        pet = pets.find(item => item.id === application.petId);
      }
    } catch {}
  }

  const petName = pet?.name || "your chosen pet";
  const petDetails = pet ? `${pet.breed} · ${pet.ageLabel} · ${pet.sex}` : "Your application is on its way to the shelter.";
  const petImage = pet?.image
    ? `<img src="${esc(pet.image)}" alt="${esc(pet.name)}" />`
    : `<span class="confirmation-pet-placeholder" aria-hidden="true">🐾</span>`;
  const status = application?.status || "Received";
  const submitted = displayDate(application?.createdAt);

  document.querySelector("#confirmationContent").innerHTML = `
    <section class="confirmation-intro">
      <div class="confirmation-check" aria-hidden="true">✓</div>
      <span class="form-eyebrow">Application received</span>
      <h1>A little closer to a new best friend.</h1>
      <p>${application ? `Thank you, ${esc(application.name)}. Your application to adopt ${esc(petName)} has been submitted.` : "Thank you for taking the first step toward adoption."}</p>
    </section>
    <div class="confirmation-grid">
      <section class="confirmation-card application-summary" aria-labelledby="summaryTitle">
        <div class="confirmation-card-heading"><h2 id="summaryTitle">Your application</h2><span>${esc(reference || "")}</span></div>
        <div class="confirmation-pet">${petImage}<div><h3>${esc(petName)}</h3><p>${esc(petDetails)}</p></div></div>
        <div class="confirmation-meta"><div><span>Current status</span><b class="status-pill">${esc(status)}</b></div><div><span>Submitted</span><b>${esc(submitted)}</b></div></div>
        <div class="confirmation-update"><b>Your part is done for now.</b><p>The shelter will review your application before reaching out. You can check its status in My applications.</p></div>
        <p class="confirmation-note">An application is not an adoption approval. The shelter will confirm next steps.</p>
      </section>
      <section class="confirmation-card next-steps" aria-labelledby="nextStepsTitle">
        <h2 id="nextStepsTitle">What happens next</h2>
        <ol><li><span>1</span><div><b>The shelter reviews</b><p>The team will read your application and learn about the home you can offer.</p></div></li><li><span>2</span><div><b>Keep an eye on your status</b><p>Visit My applications for your saved application details.</p></div></li><li><span>3</span><div><b>Meet your potential match</b><p>If your application moves forward, the shelter will guide you through the next steps.</p></div></li></ol>
        <div class="care-note"><b>Every match takes care.</b><p>Review times vary. The shelter will share more information as it becomes available.</p></div>
      </section>
    </div>
    <div class="confirmation-actions"><a class="button button-primary" href="index.html?apps=1">View my applications</a><a class="button button-outline" href="browse.html">Continue browsing</a></div>
    <p class="confirmation-saved">Your application has been saved. You can safely leave this page.</p>`;
}

renderConfirmation();
