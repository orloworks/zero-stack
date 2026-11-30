<script lang="ts">
  import { Link } from "@void/svelte";
  import SignInForm from "../src/lib/SignInForm.svelte";
  import type { Props } from "./sign-in.server";

  let { error }: Props = $props();
</script>

<main>
  <h1>Sign in</h1>
  <!-- zero-stack:sign-in-notice -->
  <SignInForm action="/sign-in?signIn" {error} />
  <Link href="/sign-up">Create an account</Link>
</main>
