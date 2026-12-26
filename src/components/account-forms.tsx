"use client";

import Link from "next/link";
import { useState, type FormEvent, type ReactNode } from "react";
import { ALLERGENS, CITIES, DEFAULT_BUDGET, type Allergen, type City, type Diet } from "@/server/domain";
import { api } from "./api";
import { Connect } from "./connect";
import { VoiceSettings } from "./voice-settings";
import { AppHeader } from "./app-header";
import { Food } from "./food";

const DIET_LABELS: Record<Diet, string> = { veg: "Vegetarian", jain: "Jain", eggetarian: "Eggetarian", nonveg: "Non-vegetarian" };
const ALLERGEN_LABELS: Record<Allergen, string> = {
  peanut: "Peanut", tree_nut: "Tree nuts", dairy: "Dairy", gluten: "Gluten", soy: "Soy", egg: "Egg", shellfish: "Shellfish",
};

function useSubmit(send: (form: FormData) => Promise<unknown>) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await send(new FormData(event.currentTarget));
      // A full page load, so nothing from another account stays in memory.
      window.location.assign("/");
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return { error, busy, submit };
}

function Shell({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return (
    <main className="account">
      <div className="account-art" aria-hidden="true"><Food dish="Veg Thali" /></div>
      <div className="panel account-form"><Link href="/" className="brand">Twiggy Genie</Link><h1>{title}</h1><p className="muted">{intro}</p>{children}</div>
    </main>
  );
}

const SAFETY = "Genie never adds food that breaks your diet or contains your allergens, even if you forget to mention them.";

/** The profile page has the main menu, so it doesn't use the log-in layout. */
function ProfileShell({ city, children }: { city: string; children: ReactNode }) {
  const logOut = async () => { await api("/api/auth/logout", "POST").catch(() => {}); window.location.assign("/"); };
  return (
    <div className="page">
      <AppHeader city={city} />
      <main className="panel account-form"><h1>Your profile</h1><p className="muted">{SAFETY}</p>{children}
        <button className="secondary" onClick={logOut}>Log out</button></main>
    </div>
  );
}

export function LoginForm() {
  const { error, busy, submit } = useSubmit((form) => api("/api/auth/login", "POST", Object.fromEntries(form)));
  return (
    <Shell title="Welcome back" intro="Log in and tell Genie what you feel like eating.">
      <form onSubmit={submit} className="form">
        <label>Email<input name="email" type="email" autoComplete="email" required /></label>
        <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? "Logging in…" : "Log in"}</button>
      </form>
      <p className="muted">New here? <Link href="/signup">Create an account</Link></p>
    </Shell>
  );
}

type Profile = { name: string; diet: Diet; allergens: Allergen[]; city: City; address: string; budget: number };

/** Signs up when there is no profile yet, and edits it when there is. */
export function ProfileForm({ profile }: { profile?: Profile }) {
  const { error, busy, submit } = useSubmit((form) => {
    const body = { ...Object.fromEntries(form), allergens: form.getAll("allergens"), budget: Number(form.get("budget")) };
    return profile ? api("/api/profile", "PATCH", body) : api("/api/auth/signup", "POST", body);
  });
  const form = (
      <form onSubmit={submit} className="form">
        <label>Name<input name="name" autoComplete="name" maxLength={80} defaultValue={profile?.name} required /></label>
        {!profile && <>
          <label>Email<input name="email" type="email" autoComplete="email" required /></label>
          <label>Password<input name="password" type="password" autoComplete="new-password" minLength={8} aria-describedby="password-hint" required />
            <small id="password-hint">At least 8 characters</small></label>
        </>}
        <fieldset><legend>Diet</legend><div className="chips">
          {(Object.keys(DIET_LABELS) as Diet[]).map((d) => (
            <label key={d} className="chip"><input type="radio" name="diet" value={d} defaultChecked={profile?.diet === d} required />{DIET_LABELS[d]}</label>))}
        </div></fieldset>
        <fieldset><legend>Allergies</legend><div className="chips">
          {ALLERGENS.map((a) => (
            <label key={a} className="chip"><input type="checkbox" name="allergens" value={a} defaultChecked={profile?.allergens.includes(a)} />{ALLERGEN_LABELS[a]}</label>))}
        </div><small>These are the only allergens restaurants list with us. For any other allergy, check with the restaurant before you order.</small></fieldset>
        <label>City<select name="city" defaultValue={profile?.city ?? ""} required>
          <option value="" disabled>Choose a city</option>
          {CITIES.map((c) => <option key={c}>{c}</option>)}
        </select></label>
        <label>Delivery address<textarea name="address" rows={2} autoComplete="street-address" minLength={5} maxLength={300} defaultValue={profile?.address} required /></label>
        <label>Usual budget per order (₹)<input name="budget" type="number" inputMode="numeric" min={1} max={100000} defaultValue={profile?.budget ?? DEFAULT_BUDGET} required /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? "Saving…" : profile ? "Save changes" : "Create account"}</button>
      </form>
  );
  if (profile) return <ProfileShell city={profile.city}>{form}<VoiceSettings /><Connect /></ProfileShell>;
  return (
    <Shell title="Create your account" intro={SAFETY}>
      {form}
      <p className="muted">Already have an account? <Link href="/login">Log in</Link></p>
    </Shell>
  );
}
