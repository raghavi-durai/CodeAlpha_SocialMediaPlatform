# Orbit — Mini Social Media Platform

A clean, full-stack mini social media app built with **HTML, CSS, JavaScript** on the frontend, **Express.js** on the backend, and **SQLite** (`node:sqlite`) for the relational database.

## Features
- **Authentication**: Register, sign in, sign out with salted `scrypt` password hashing and HttpOnly session cookies.
- **User Profiles**: Cover banner, avatar color picker, bio, location, website, editable profile, post count, and clickable Followers / Following lists.
- **Posts & Comments**: Create posts (with optional image URL and 500-char counter), delete own posts, expand inline comments, reply, and delete own comments.
- **Like & Follow System**: Toggle likes on posts with live counts, follow/unfollow users, `For You` and `Following` home feeds, and a `Who to follow` discovery card.
- **Explore & Search**: Search people and posts in real time.

## Database Schema (`data/orbit.db`)
- `users` — accounts, profile metadata, avatar/cover colors
- `sessions` — server-side auth sessions
- `posts` — user posts and optional image URLs
- `comments` — replies linked to posts and users
- `likes` — composite `(user_id, post_id)` table
- `followers` — composite `(follower_id, following_id)` graph

## Running Locally
```bash
npm install
npm start
```
Then open `http://localhost:3000`.

## Demo Accounts
The database seeds automatically on first run. All seeded accounts use the password `password123`:
- `@maya` (`maya@orbit.app`)
- `@arjun` (`arjun@orbit.app`)
- `@claire` (`claire@orbit.app`)
- `@devon` (`devon@orbit.app`)
- `@sofia` (`sofia@orbit.app`)
