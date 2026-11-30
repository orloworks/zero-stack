<script lang="ts">
  import { Link } from "@void/svelte";

  // Where the subscribe form on another site lands. Edit the words freely; it must not say whether the address was already subscribed.
</script>

<main>
  <h1>Check your inbox to confirm</h1>
  <p role="status">If the address can join, a mail with a confirmation link is on its way. Nothing is sent to it until you press Confirm in that mail.</p>
  <p>No mail after a few minutes? Check your spam folder, or <Link href="/subscribe">try again</Link>.</p>
</main>
