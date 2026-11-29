import { createSignal, Show } from "solid-js";
import { auth } from "void/client";

export default function SignIn() {
  const [error, setError] = createSignal("");
  return (
    <main>
      <h1>Sign in</h1>
      <form
        method="post"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void (async () => {
            const res = await auth.signIn.email({ email: String(f.get("email")), password: String(f.get("password")) });
            if (res.error) setError(res.error.message ?? "Sign in failed");
            else location.href = "/";
          })();
        }}
      >
        <input name="email" type="email" placeholder="Email" required />
        <input name="password" type="password" placeholder="Password" required />
        <button type="submit">Sign in</button>
        <Show when={error()}>
          <p role="alert">{error()}</p>
        </Show>
      </form>
      <a href="/sign-up">Create an account</a>
    </main>
  );
}
