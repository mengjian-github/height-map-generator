"use client";

import { useState } from "react";

export default function ContactForm({
  labels,
}: {
  labels: {
    email: string;
    message: string;
    submit: string;
    sending: string;
    sent: string;
    error: string;
  };
}) {
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status === "sending") return;
    setStatus("sending");
    try {
      const response = await fetch("/api/_site/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, message }),
      });
      if (!response.ok) throw new Error(`status_${response.status}`);
      await response.json().catch(() => null);
      setStatus("sent");
      setMessage("");
    } catch {
      setStatus("error");
    }
  }

  const statusText =
    status === "sending"
      ? labels.sending
      : status === "sent"
        ? labels.sent
        : status === "error"
          ? labels.error
          : "";

  return (
    <form className="site-contact-form" data-shipsite-contact onSubmit={onSubmit}>
      <label className="site-field">
        <span>{labels.email}</span>
        <input
          type="email"
          name="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </label>
      <label className="site-field">
        <span>{labels.message}</span>
        <textarea
          name="message"
          required
          rows={6}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
      </label>
      <button className="ss-primary" type="submit" aria-busy={status === "sending"} disabled={status === "sending"}>
        {status === "sending" ? labels.sending : labels.submit}
      </button>
      <p data-shipsite-status role="status" aria-live="polite" className={"site-contact-status" + (status === "error" ? " is-error" : "")}>
        {statusText}
      </p>
    </form>
  );
}
