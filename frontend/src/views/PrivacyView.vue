<script setup lang="ts">
const issuesUrl = "https://github.com/BraedenKilburn/ScrumPoker/issues";
</script>

<template>
  <main class="privacy">
    <article>
      <header>
        <h1>Privacy</h1>
        <p class="updated">Last updated December 21, 2026</p>
        <p class="lede">
          Scrum Poker has no accounts, no analytics and no tracking. This page says exactly what the
          app does with what you give it, which is very little.
        </p>
      </header>

      <section aria-labelledby="privacy-room">
        <h2 id="privacy-room">What the server sees</h2>
        <p>When you join a room, your browser sends the server:</p>
        <ul>
          <li>the display name you type, and the emoji avatar if you picked one;</li>
          <li>the room code, and whether you vote or watch;</li>
          <li>your votes and reactions;</li>
          <li>a random session ID made by your browser, so a reload puts you back in your seat.</li>
        </ul>
        <p>
          The server passes these to the other people in the room, which is the point of the app. It
          keeps them only in memory: nothing is written to a database or to disk. When you leave,
          your name, avatar and vote are dropped. When the room's host leaves, the whole room is
          deleted. If you lose your connection, your seat is held for 30 seconds so you can rejoin,
          then removed. A server restart deletes everything.
        </p>
        <p>
          Choose a display name you are happy for your teammates to see. It does not need to be your
          real name.
        </p>
      </section>

      <section aria-labelledby="privacy-browser">
        <h2 id="privacy-browser">What stays in your browser</h2>
        <p>
          To save you retyping, the app keeps a few things in your browser's local storage, on your
          device only:
        </p>
        <ul>
          <li>your display name and avatar;</li>
          <li>your last three rooms, with the name, avatar, deck and role you used in each;</li>
          <li>
            your settings: theme, sound, desktop notifications, and the 3D table's camera and
            shortcuts.
          </li>
        </ul>
        <p>
          The session ID lives in the tab's session storage and is cleared when you leave the room
          or close the tab. Scrum Poker sets no cookies. Clearing this site's data in your browser
          removes all of it.
        </p>
      </section>

      <section aria-labelledby="privacy-logs">
        <h2 id="privacy-logs">Logs</h2>
        <p>
          Every few minutes the server logs how many rooms, people and connections it has, and how
          much memory it is using. These are bare counts with no names, room codes or addresses.
          Display names, session IDs and IP addresses are never logged.
        </p>
      </section>

      <section aria-labelledby="privacy-hosting">
        <h2 id="privacy-hosting">Hosting</h2>
        <p>
          The app runs on a server rented from a cloud hosting provider. As with any website, your
          IP address reaches that server so it can answer you. Scrum Poker does not record or store
          it.
        </p>
      </section>

      <section aria-labelledby="privacy-never">
        <h2 id="privacy-never">What we don't do</h2>
        <ul>
          <li>No analytics, ads, tracking pixels or third-party scripts.</li>
          <li>No external fonts or content networks: every file comes from this site.</li>
          <li>No selling or sharing of anything you send.</li>
        </ul>
        <p>
          Links to the project's GitHub repository take you to GitHub, whose own privacy policy
          applies there.
        </p>
      </section>

      <section aria-labelledby="privacy-changes">
        <h2 id="privacy-changes">Changes and questions</h2>
        <p>
          Scrum Poker is open source, so anyone can check this page against the code. If what the
          app does changes, this page changes with it and the date above moves.
        </p>
        <p>
          Questions or concerns go to
          <a :href="issuesUrl" target="_blank" rel="noopener">the project's GitHub issues</a>.
          Issues are public, so please don't include anything personal in one.
        </p>
      </section>
    </article>
  </main>
</template>

<style scoped>
.privacy {
  display: flex;
  justify-content: center;
  padding: 3rem 1rem 4rem;
}

article {
  width: 100%;
  max-width: 42rem;
  line-height: 1.65;
}

h1 {
  margin: 0;
  font-size: clamp(2rem, 5vw, 2.6rem);
  letter-spacing: -0.02em;
}

.updated {
  margin: 0.4rem 0 1.5rem;
  color: var(--p-text-muted-color);
  font-size: 0.9rem;
}

.lede {
  margin: 0 0 1rem;
  font-size: 1.1rem;
}

section {
  margin-top: 2.25rem;
}

h2 {
  margin: 0 0 0.6rem;
  font-size: 1.2rem;
}

p,
ul {
  margin: 0 0 0.85rem;
}

ul {
  padding-left: 1.25rem;
}

li + li {
  margin-top: 0.3rem;
}

a {
  color: var(--p-primary-color);
}
</style>
