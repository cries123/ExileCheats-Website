# Exile Cheats — Website

![Preview](assets/preview.jpg)

Premium cheat seller website for Exile Cheats. Dark theme, frosted glass UI, JetBrains Mono font, red (#EF4444) accent.

**[Live Site](https://cries123.github.io/ExileCheats-Website/)**

## Pages

- **Landing** (`index.html`) — Hero, product showcase, features, pricing, testimonials, FAQ, footer
- **Dashboard** (`dashboard.html`) — Customer dashboard with KeyAuth license key validation
- **Status** (`status.html`) — Per-product detection status, service status, uptime history, incidents
- **Admin** (`admin.html`) — Full admin panel for products, orders, customers, deliverables, status management

## Tech

Static HTML/CSS/JS — no framework, no build step. Deploy to any static hosting.

- GSAP ScrollTrigger animations
- Canvas particle network (hero)
- KeyAuth API integration (dashboard)
- localStorage-backed admin panel

## Admin Panel

Sign in with the admin account from Firebase Authentication (there is no default login).

Sections: Overview, Products (CRUD), Orders (deliver/filter), Customers, Deliverables (download config + email templates), Status Management (detection + incidents), Settings.

## Branding

| Token | Value |
|-------|-------|
| Accent | `#EF4444` |
| Background | `#06060b` |
| Font | JetBrains Mono |
| Logo | Red shield SVG |
| Style | Dark, frosted glass panels |
