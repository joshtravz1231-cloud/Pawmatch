# PawMatch

A responsive pet adoption website with a small Python API and SQLite database.

## Start the site

### With Docker (recommended)

1. Install and start Docker Desktop.
2. Copy `.env.example` to `.env`, then replace the sample admin key and password.
3. Run `docker compose up --build` the first time, or after changing `server.py`, `Dockerfile`, or `docker-compose.yml`.
4. Open [http://localhost:8080](http://localhost:8080).

### With Python

1. Install Python 3.12 or newer.
2. Copy `.env.example` to `.env`, then replace the sample admin key and password.
3. In this folder, run `py server.py` on Windows or `python3 server.py` on macOS/Linux.
4. Open [http://localhost:8080](http://localhost:8080).

The Python server loads `.env` automatically. Do not share your real `.env` file; share `.env.example` and create a private `.env` on each device.

The first server start creates the bootstrap admin account from the `PAWMATCH_BOOTSTRAP_ADMIN_USERNAME` and `PAWMATCH_BOOTSTRAP_ADMIN_PASSWORD` values in `.env`, if that username does not already exist. Passwords are stored as salted scrypt hashes. New registrations receive the `user` role; only the bootstrap account receives the `admin` role. Keep the bootstrap password private and replace it before making the site available to others.

The home page, browse page, confirmation page, styles, browser scripts, and `pictures` folder are mounted from this folder. Changes to those files appear after refreshing the page; you do not need to rebuild. Rebuild after changing `server.py` or `Dockerfile` (the first time you add the admin pages, rebuild so the new API routes and database column are applied); Compose will apply changes to `docker-compose.yml` when you run `docker compose up`.

The database is stored in `data/pawmatch.sqlite` on your computer and survives container rebuilds. Stop the site with `Ctrl+C`; run `docker compose down` to stop and remove its container. The database file remains in `data`.

## Add pets and review applications

The public site reads adoptable pets from the database. Edit `example-pet.json` with the pet details, then open Command Prompt in this folder and send it to `/api/pets`. Set the key to the same value you put in `.env`:

```cmd
set PAWMATCH_ADMIN_KEY=your-private-key-from-.env
curl.exe -X POST http://localhost:8080/api/pets -H "Content-Type: application/json" -H "X-Admin-Key: %PAWMATCH_ADMIN_KEY%" --data-binary "@example-pet.json"
```

Review submitted applications at `/api/admin/applications`, using the same `X-Admin-Key` header. The API returns applicant contact details, so keep the admin key private and use this local demo only on a trusted computer. The admin key is disabled if it is not set.

## Admin pages

Log in on the home page with the bootstrap admin account. An **Admin dashboard** button appears in the header, which opens:

- `admin-dashboard.html` — live counts, recent applications and activity
- `manage-pets.html` — add, edit, and delete pets (photos are a URL or a path like `pictures/dog1.jpg`)
- `applications.html` — search, filter, view, mark Under Review, approve, or reject applications
- `reports.html` — charts built from the database, and a CSV export of all applications

These pages are only served to signed-in admins; everyone else is redirected to the login screen. Approving an application marks the pet as Adopted and removes it from the public site. Rejecting or re-opening that application makes the pet available again. A pet with applications cannot be deleted; mark it Adopted instead.

## Included

- Search, filter, and sort pets loaded from SQLite.
- View pet profiles and submit adoption applications saved in SQLite.
- Review applications through the protected admin API.
- Username and password registration, login, and logout create database-backed sessions. Admin sessions can use the protected admin API.
- Favorite pets and the “My applications” list are still kept in the current browser; applications submitted while signed in are also linked to that account in the database.
- Pet photos load from their image URLs, so an internet connection is needed for photos.

## Project files

- `index.html`, `browse.html`, `application-submitted.html` — home and adoption pages
- `admin-dashboard.html`, `manage-pets.html`, `applications.html`, `reports.html`, `admin.css`, `admin.js` — admin pages
- `styles.css`, `pages.css`, `hero.css`, `app.js`, `browse.js`, `confirmation.js` — site styling and browser behavior
- `pictures/` — local banner and other image assets
- `server.py` — API and SQLite database setup
- `Dockerfile`, `docker-compose.yml` — local Docker service and persistent database mount
- `.env.example` — sample admin key configuration
#
