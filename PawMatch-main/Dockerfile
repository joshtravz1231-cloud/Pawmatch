FROM python:3.12-slim
WORKDIR /app
COPY index.html browse.html application-submitted.html admin-dashboard.html admit.html manage-pets.html applications.html reports.html styles.css pages.css hero.css admin.css app.js browse.js confirmation.js admin.js server.py ./
COPY pictures/ ./pictures/
ENV PORT=8080 PAWMATCH_DB=/data/pawmatch.sqlite
EXPOSE 8080
CMD ["python", "server.py"]
