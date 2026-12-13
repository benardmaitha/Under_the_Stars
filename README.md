# Under The Stars — underthestars.co.ke

Vite + React + Tailwind v4 front end, with a Netlify Functions backend for ticketing (no separate database to set up — data is stored in Netlify Blobs, built into Netlify).

    npm install
    npm run dev        # site only (ticketing needs Netlify, see below)
    npm run build      # outputs ./dist

To run everything locally (site + /api): `npx netlify dev`.

## What's where
- `src/App.tsx` – the public site (unchanged design). Ticket buttons open the in-site checkout when an event is live; otherwise they fall back to the old Haaafla link.
- `src/Checkout.tsx`, `src/TicketCards.tsx`, `src/TicketPage.tsx` – buying flow and the `/ticket/<code>` page.
- `src/Welcome.tsx` – Christmas welcome (shows 1 Dec 2026 – 6 Jan 2027; add `?welcome=1` to preview).
- `src/portal/*` – `/portal` for owner, organisers, co-organisers and scanners.
- `netlify/functions/api.mts` – the API. `netlify/lib/*` – accounts, money split, M-Pesa, email, storage.
- `netlify/functions/reconcile.mts` – every 5 min double-checks payments whose callback never arrived.

## Setup (once)
1. Netlify → Site configuration → Environment variables: add the ones in `.env.example` (at minimum `JWT_SECRET`, `OWNER_EMAIL`, `OWNER_PASSWORD`, `DEFAULT_ORGANISER_PASSWORD`).
2. Redeploy. Open `/portal`, sign in as the owner, check the **Setup** tab.
3. To test with no real money add `MPESA_SIMULATE=true`; remove it before going live.
4. Go live: add the M-Pesa variables. Callback URLs are generated automatically per payment — nothing to register for STK Push. For payouts (B2C) the Daraja portal asks for Result/Timeout URLs; any valid https URL is accepted there because each request carries its own.
