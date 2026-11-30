"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  WhatsappLogo,
  LockKey,
  EnvelopeSimple,
  CircleNotch,
  ArrowRight,
  UserPlus,
  User,
  ShieldCheck,
  CheckCircle,
} from "@phosphor-icons/react";
import PhoneInputWithCountry from "@/components/ui/PhoneInputWithCountry";
import { safeRedirectPath } from "@/lib/safe-redirect";

function AuthPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirectTo = safeRedirectPath(searchParams?.get("redirect"));
  const initialMode = searchParams?.get("mode") === "register" ? "register" : "password";

  const [authMethod, setAuthMethod] = useState<"password" | "otp" | "register">(initialMode);

  // OTP State
  const [step, setStep] = useState<1 | 2>(1);
  const [phoneNumber, setPhoneNumber] = useState("");
  const [otp, setOtp] = useState("");

  // Login State
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [needsCode, setNeedsCode] = useState(false);
  const [code, setCode] = useState("");

  // Registration State
  const [regFullName, setRegFullName] = useState("");
  const [regEmail, setRegEmail] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [regPhone, setRegPhone] = useState("");

  // Feedback State
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");
  const [infoMessage, setInfoMessage] = useState("");

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phoneNumber || phoneNumber.length < 7) {
      setError("Please enter a valid WhatsApp phone number with country code.");
      return;
    }
    setError("");
    setInfoMessage("");
    setIsLoading(true);

    try {
      const res = await fetch("/api/auth/send-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: phoneNumber }),
      });
      const data = await res.json();
      if (data.success) {
        if (data.devOtp) {
          setOtp(data.devOtp);
          setInfoMessage(`Demo Mode Active: Verification code is ${data.devOtp}`);
        } else {
          setInfoMessage("Verification code sent to your WhatsApp!");
        }
        setStep(2);
      } else {
        setError(data.error || "Failed to send OTP.");
      }
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (otp.length !== 6) {
      setError("OTP must be 6 digits.");
      return;
    }
    setError("");
    setIsLoading(true);

    try {
      const res = await fetch("/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: phoneNumber, otp }),
      });
      const data = await res.json();
      if (data.success) {
        if (data.isNewUser) {
          router.push(`/onboarding${redirectTo ? `?redirect=${encodeURIComponent(redirectTo)}` : ""}`);
        } else {
          router.push(redirectTo || "/dashboard");
        }
      } else {
        setError(data.error || "Invalid OTP code.");
      }
    } catch {
      setError("An error occurred during verification. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identifier || !password) {
      setError("Please enter your email or phone number and password.");
      return;
    }
    setError("");
    setIsLoading(true);

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier, password, code: code || undefined }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        if (data.home === "/admin/security") {
          router.push(data.home);
        } else if (data.home?.startsWith("/admin")) {
          router.push(redirectTo.startsWith("/admin") ? redirectTo : data.home);
        } else {
          router.push(redirectTo || "/dashboard");
        }
      } else if (data.staffLogin) {
        router.push("/staff/login");
      } else {
        if (data.needsCode) setNeedsCode(true);
        setError(data.error || "Invalid credentials. Please verify your details.");
      }
    } catch {
      setError("An error occurred. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!regFullName.trim()) {
      setError("Please enter your full legal name.");
      return;
    }
    if (!regEmail.trim() || !regEmail.includes("@")) {
      setError("Please enter a valid email address.");
      return;
    }
    if (regPassword.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }

    setError("");
    setIsLoading(true);

    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: regFullName,
          email: regEmail,
          password: regPassword,
          phone: regPhone.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        router.push(redirectTo || "/dashboard");
      } else {
        setError(data.error || "Could not complete account creation.");
      }
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <main id="main-content" className="min-h-[100dvh] flex items-center justify-center bg-[#FFFFFF] p-4 select-none font-sans">
      <div className="max-w-md w-full bg-[#FFFFFF] border border-[#E2E8F0] rounded-2xl sm:rounded-3xl p-6 sm:p-9 shadow-[0_10px_25px_-5px_rgba(10,20,47,0.08)]">
        {/* Header */}
        <div className="mb-6 text-center">
          <span className="mb-1 block text-xs font-bold uppercase tracking-widest text-[var(--orange-text)]">
            {authMethod === "register" ? "Create Account" : "Member Access"}
          </span>
          <h1 className="text-2xl font-bold text-[#0F172A] tracking-tight">
            {authMethod === "register" ? "Join GCC Startup" : "Sign In to GCC Startup"}
          </h1>
          <p className="text-xs text-[#64748B] mt-1.5 leading-relaxed">
            {authMethod === "register"
              ? "Instant member account for company formation, KYC vault & banking"
              : "Access your companies, document vault, and milestone pipeline"}
          </p>
        </div>

        {/* Method Tabs */}
        <div className="mb-6 grid grid-cols-3 gap-1 rounded-[var(--radius-sm)] bg-[var(--surface-hover)] p-1 text-sm font-bold">
          <button
            type="button"
            aria-pressed={authMethod === "password"}
            onClick={() => {
              setAuthMethod("password");
              setError("");
              setInfoMessage("");
            }}
            className={`flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-[var(--radius-sm)] transition-all ${
              authMethod === "password"
                ? "bg-[#FFFFFF] text-[#0F172A] shadow-sm"
                : "text-[#64748B] hover:text-[#0F172A]"
            }`}
          >
            <LockKey className="w-3.5 h-3.5" />
            Password
          </button>
          <button
            type="button"
            aria-pressed={authMethod === "otp"}
            onClick={() => {
              setAuthMethod("otp");
              setError("");
              setInfoMessage("");
            }}
            className={`flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-[var(--radius-sm)] transition-all ${
              authMethod === "otp"
                ? "bg-[#FFFFFF] text-[#0F172A] shadow-sm"
                : "text-[#64748B] hover:text-[#0F172A]"
            }`}
          >
            <WhatsappLogo className="w-3.5 h-3.5 text-[#16A34A]" />
            WhatsApp
          </button>
          <button
            type="button"
            aria-pressed={authMethod === "register"}
            onClick={() => {
              setAuthMethod("register");
              setError("");
              setInfoMessage("");
            }}
            className={`flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-[var(--radius-sm)] transition-all ${
              authMethod === "register"
                ? "bg-[#FFFFFF] text-[#0F172A] shadow-sm"
                : "text-[#64748B] hover:text-[#0F172A]"
            }`}
          >
            <UserPlus className="w-3.5 h-3.5 text-[#F26522]" />
            Register
          </button>
        </div>

        {error && (
          <div role="alert" className="mb-5 flex items-center gap-2 rounded-[var(--radius-sm)] border border-[var(--danger-border)] bg-[var(--danger-lt)] p-3 text-sm font-semibold text-[var(--text)]">
            <span>⚠️</span>
            <span>{error}</span>
          </div>
        )}

        {infoMessage && (
          <div role="status" className="mb-5 flex items-center gap-2 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--blue-lt)] p-3 text-sm font-semibold text-[var(--blue-dk)]">
            <span>ℹ️</span>
            <span>{infoMessage}</span>
          </div>
        )}

        {/* Tab 1: Password Login */}
        {authMethod === "password" && (
          <form onSubmit={handlePasswordLogin} className="space-y-4">
            <div>
              <label htmlFor="identifier" className="mb-1.5 block text-sm font-semibold text-[var(--text)]">
                Email Address or WhatsApp Number
              </label>
              <div className="relative">
                <EnvelopeSimple className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  id="identifier"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="you@example.com or +971501234567"
                  autoComplete="username"
                  className="min-h-12 w-full rounded-[var(--radius-sm)] border border-[var(--border)] pl-10 pr-3.5 text-base text-[var(--text)] focus:outline-2 focus:outline-[var(--blue)]"
                  disabled={isLoading}
                  required
                />
              </div>
            </div>

            <div>
              <label htmlFor="password" className="mb-1.5 block text-sm font-semibold text-[var(--text)]">
                Password
              </label>
              <div className="relative">
                <LockKey className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  id="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="min-h-12 w-full rounded-[var(--radius-sm)] border border-[var(--border)] pl-10 pr-3.5 text-base text-[var(--text)] focus:outline-2 focus:outline-[var(--blue)]"
                  disabled={isLoading}
                  required
                />
              </div>
            </div>

            {needsCode && (
              <div>
                <label htmlFor="code" className="mb-1.5 block text-sm font-semibold text-[var(--text)]">
                  Authenticator Code
                </label>
                <input
                  type="text"
                  id="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                  className="min-h-12 w-full rounded-[var(--radius-sm)] border border-[var(--border)] px-4 text-center font-mono text-lg tracking-widest text-[var(--text)] focus:outline-2 focus:outline-[var(--blue)]"
                  disabled={isLoading}
                  required
                  autoFocus
                />
              </div>
            )}

            <button
              type="submit"
              disabled={isLoading || !identifier || !password}
              className="btn btn-primary w-full"
            >
              {isLoading ? <CircleNotch className="w-4 h-4 animate-spin" /> : "Sign In with Password"}
            </button>
          </form>
        )}

        {/* Tab 2: WhatsApp OTP */}
        {authMethod === "otp" && (
          <>
            {step === 1 ? (
              <form onSubmit={handleSendOtp} className="space-y-4">
                <div>
                  <label htmlFor="phone" className="mb-1.5 block text-sm font-semibold text-[var(--text)]">
                    WhatsApp Phone Number
                  </label>
                  <PhoneInputWithCountry
                    id="phone"
                    value={phoneNumber}
                    onChange={(val) => setPhoneNumber(val)}
                    placeholder="50 123 4567"
                    disabled={isLoading}
                  />
                </div>
                <button
                  type="submit"
                  disabled={isLoading || !phoneNumber.trim()}
                  className="btn btn-primary w-full"
                >
                  {isLoading ? <CircleNotch className="w-4 h-4 animate-spin" /> : <WhatsappLogo className="w-5 h-5" />}
                  Send WhatsApp Code
                </button>
              </form>
            ) : (
              <form onSubmit={handleVerifyOtp} className="space-y-4">
                <div>
                  <label htmlFor="otp" className="mb-1.5 block text-sm font-semibold text-[var(--text)]">
                    6-Digit Verification Code
                  </label>
                  <input
                    type="text"
                    id="otp"
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder="123456"
                    maxLength={6}
                    className="min-h-12 w-full rounded-[var(--radius-sm)] border border-[var(--border)] px-4 text-center font-mono text-lg tracking-widest text-[var(--text)] focus:outline-2 focus:outline-[var(--blue)]"
                    disabled={isLoading}
                    required
                  />
                </div>

                <button
                  type="submit"
                  disabled={isLoading || otp.length !== 6}
                  className="btn btn-primary w-full"
                >
                  {isLoading ? <CircleNotch className="w-4 h-4 animate-spin" /> : "Verify & Sign In"}
                </button>

                <div className="text-center pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setStep(1);
                      setOtp("");
                      setError("");
                    }}
                    className="min-h-11 cursor-pointer px-2 text-sm font-bold underline"
                  >
                    &larr; Change Phone Number
                  </button>
                </div>
              </form>
            )}
          </>
        )}

        {/* Tab 3: Create Account */}
        {authMethod === "register" && (
          <form onSubmit={handleRegister} className="space-y-4">
            <div>
              <label htmlFor="regName" className="mb-1.5 block text-sm font-semibold text-[var(--text)]">
                Full Legal Name
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  id="regName"
                  value={regFullName}
                  onChange={(e) => setRegFullName(e.target.value)}
                  placeholder="Tariq Al-Mansoor"
                  className="min-h-12 w-full rounded-[var(--radius-sm)] border border-[var(--border)] pl-10 pr-3.5 text-base text-[var(--text)] focus:outline-2 focus:outline-[var(--blue)]"
                  disabled={isLoading}
                  required
                />
              </div>
            </div>

            <div>
              <label htmlFor="regEmail" className="mb-1.5 block text-sm font-semibold text-[var(--text)]">
                Email Address
              </label>
              <div className="relative">
                <EnvelopeSimple className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  id="regEmail"
                  value={regEmail}
                  onChange={(e) => setRegEmail(e.target.value)}
                  placeholder="tariq@example.com"
                  className="min-h-12 w-full rounded-[var(--radius-sm)] border border-[var(--border)] pl-10 pr-3.5 text-base text-[var(--text)] focus:outline-2 focus:outline-[var(--blue)]"
                  disabled={isLoading}
                  required
                />
              </div>
            </div>

            <div>
              <label htmlFor="regPassword" className="mb-1.5 block text-sm font-semibold text-[var(--text)]">
                Create Password (min. 6 characters)
              </label>
              <div className="relative">
                <LockKey className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  id="regPassword"
                  value={regPassword}
                  onChange={(e) => setRegPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="min-h-12 w-full rounded-[var(--radius-sm)] border border-[var(--border)] pl-10 pr-3.5 text-base text-[var(--text)] focus:outline-2 focus:outline-[var(--blue)]"
                  disabled={isLoading}
                  required
                />
              </div>
            </div>

            <div>
              <label htmlFor="regPhone" className="mb-1.5 block text-sm font-semibold text-[var(--text)]">
                WhatsApp Phone Number (Optional)
              </label>
              <PhoneInputWithCountry
                id="regPhone"
                value={regPhone}
                onChange={(val) => setRegPhone(val)}
                placeholder="50 123 4567"
                disabled={isLoading}
              />
            </div>

            <button
              type="submit"
              disabled={isLoading || !regFullName || !regEmail || regPassword.length < 6}
              className="btn btn-primary w-full"
            >
              {isLoading ? <CircleNotch className="w-4 h-4 animate-spin" /> : "Create account"}
            </button>
          </form>
        )}

        {/* Footer info & Guided wizard link */}
        <div className="mt-8 pt-5 border-t border-[#E2E8F0] text-center space-y-2">
          {authMethod !== "register" ? (
            <p className="text-sm text-[var(--text-tertiary)]">
              New to GCC Startup?{" "}
              <button
                type="button"
                onClick={() => setAuthMethod("register")}
                className="inline-flex min-h-11 cursor-pointer items-center font-bold text-[var(--orange-text)] underline"
              >
                Create an Account &rarr;
              </button>
            </p>
          ) : (
            <p className="text-sm text-[var(--text-tertiary)]">
              Already have an account?{" "}
              <button
                type="button"
                onClick={() => setAuthMethod("password")}
                className="inline-flex min-h-11 cursor-pointer items-center font-bold underline"
              >
                Sign In &rarr;
              </button>
            </p>
          )}

          <p className="text-sm text-[var(--text-tertiary)]">
            Need a tailored corporate package?{" "}
            <Link
              href={`/onboarding${redirectTo ? `?redirect=${encodeURIComponent(redirectTo)}` : ""}`}
              className="inline-flex min-h-11 items-center gap-1 font-semibold underline"
            >
              Start Guided Onboarding <ArrowRight className="w-3 h-3" />
            </Link>
          </p>
        </div>
      </div>
    </main>
  );
}

export default function AuthPage() {
  return (
    <Suspense fallback={null}>
      <AuthPageInner />
    </Suspense>
  );
}
