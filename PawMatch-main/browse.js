const $ = selector => document.querySelector(selector);
const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[char]));

let pets = [];
let search = "";
let sort = "newest";
let toastTimer;
const favorites = new Set(JSON.parse(localStorage.getItem("pawmatch-favorites") || "[]"));

function showToast(message) {
  const toast = $("#browseToast");
  toast.textContent = message;
  toast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("visible"), 2500);
}

function petCard(pet) {
  const saved = favorites.has(pet.id);
  return `<article class="pet-card browse-pet-card" data-id="${esc(pet.id)}" tabindex="0" aria-label="View ${esc(pet.name)}, ${esc(pet.breed)}">
    <div class="pet-image"><img src="${esc(pet.image)}" alt="${esc(pet.name)}, an adoptable ${esc(pet.species).toLowerCase()}" loading="lazy" />
      <span class="pet-badge">Available</span>
      <button class="pet-heart ${saved ? "saved" : ""}" data-favorite="${esc(pet.id)}" aria-label="${saved ? "Remove" : "Save"} ${esc(pet.name)} as a favorite" aria-pressed="${saved}">${saved ? "♥" : "♡"}</button>
    </div>
    <div class="pet-info"><div class="pet-title-row"><h2>${esc(pet.name)}</h2><span class="pet-age">${esc(pet.ageLabel)} · ${esc(pet.sex)}</span></div>
      <p class="pet-meta">${esc(pet.breed)}</p><div class="pet-card-bottom"><span class="pet-temper">${esc(pet.temperament)}</span><span class="pet-cta">Meet ${esc(pet.name)} <i>→</i></span></div>
    </div>
  </article>`;
}

function selectedValues(name) {
  return [...document.querySelectorAll(`input[name="${name}"]:checked`)].map(input => input.value);
}

function inAgeGroup(pet, groups) {
  if (!groups.length) return true;
  const age = Number(pet.age);
  return groups.some(group => {
    if (group === "baby") return age <= 1;
    if (group === "young") return age > 1 && age <= 3;
    if (group === "adult") return age > 3 && age < 7;
    return age >= 7;
  });
}

function renderPets() {
  const species = selectedValues("species");
  const ages = selectedValues("age");
  const sexes = selectedValues("sex");
  const sizes = selectedValues("size");
  let results = pets.filter(pet => {
    const text = `${pet.name} ${pet.breed} ${pet.species} ${pet.temperament}`.toLowerCase();
    return (!search || text.includes(search.toLowerCase())) &&
      (!species.length || species.includes(pet.species)) &&
      inAgeGroup(pet, ages) &&
      (!sexes.length || sexes.includes(pet.sex)) &&
      (!sizes.length || sizes.includes(pet.size));
  });

  if (sort === "oldest") results.sort((a, b) => Number(b.age) - Number(a.age));
  if (sort === "name") results.sort((a, b) => a.name.localeCompare(b.name));

  $("#browseGrid").innerHTML = results.map(petCard).join("");
  $("#browseCount").textContent = `Showing ${results.length} of ${pets.length} available pets`;
  $("#browseEmpty").hidden = results.length > 0;
  $("#browseEmpty h2").textContent = pets.length ? "No matching pets" : "No pets listed yet";
  $("#browseEmpty p").textContent = pets.length
    ? "Try changing your search or filters."
    : "Please check back soon for pets looking for a home.";
}

$("#browseSearch").addEventListener("input", event => {
  search = event.target.value.trim();
  renderPets();
});
$("#browseSort").addEventListener("change", event => {
  sort = event.target.value;
  renderPets();
});
document.querySelectorAll(".browse-filter-group input").forEach(input => {
  input.addEventListener("change", renderPets);
});
$("#browseGrid").addEventListener("click", event => {
  const favorite = event.target.closest("[data-favorite]");
  if (favorite) {
    event.stopPropagation();
    const id = favorite.dataset.favorite;
    if (favorites.has(id)) {
      favorites.delete(id);
      showToast("Removed from your favorites");
    } else {
      favorites.add(id);
      showToast("Saved to your favorites");
    }
    localStorage.setItem("pawmatch-favorites", JSON.stringify([...favorites]));
    renderPets();
    return;
  }
  const card = event.target.closest(".browse-pet-card");
  if (card) location.href = `index.html?pet=${encodeURIComponent(card.dataset.id)}`;
});
$("#browseGrid").addEventListener("keydown", event => {
  if ((event.key === "Enter" || event.key === " ") && event.target.matches(".browse-pet-card")) {
    event.preventDefault();
    location.href = `index.html?pet=${encodeURIComponent(event.target.dataset.id)}`;
  }
});
document.addEventListener("keydown", event => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    $("#browseSearch").focus();
  }
});

const menuToggle = $("#menuToggle");
const mainNav = $("#mainNav");
menuToggle.addEventListener("click", () => {
  const open = mainNav.classList.toggle("open");
  menuToggle.setAttribute("aria-expanded", String(open));
  menuToggle.textContent = open ? "×" : "☰";
});
mainNav.addEventListener("click", event => {
  if (event.target.matches("a")) {
    mainNav.classList.remove("open");
    menuToggle.setAttribute("aria-expanded", "false");
    menuToggle.textContent = "☰";
  }
});

async function loadPets() {
  try {
    const response = await fetch("/api/pets");
    if (!response.ok) throw new Error("Could not load pets");
    pets = await response.json();
  } catch (error) {
    showToast("Could not connect to the PawMatch database");
  }
  renderPets();
}

loadPets();
