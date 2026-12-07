import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import {
    operationalSession
} from "../lib/operational-session.js";

export default function ProtectedWalletPage({
    role,
    children
}) {
    const [attempt, setAttempt] = useState(0);
    const [ready, setReady] = useState(false);
    const [error, setError] = useState("");

    useEffect(() => {
        let disposed = false;
        let invalidated = false;
        let context = null;

        const provider = window.ethereum;

        setReady(false);
        setError("");

        function invalidate() {
            invalidated = true;

            if (context) {
                operationalSession.invalidate(context);
            }

            if (!disposed) {
                setReady(false);
                setError(
                    "Your wallet changed or disconnected. " +
                    "Return to your portal to authenticate again."
                );
            }
        }

        function accountsChanged(accounts) {
            const wallet = String(
                accounts?.[0] || ""
            ).toLowerCase();

            if (!context || wallet !== context.wallet) {
                invalidate();
            }
        }

        provider?.on?.(
            "accountsChanged", accountsChanged
        );

        provider?.on?.(
            "disconnect", invalidate
        );

        async function initialize() {
            try {
                context = operationalSession.activate(
                    role,
                    sessionStorage.getItem("wallet")
                );

                await operationalSession.authorize(context);

                if (!disposed && !invalidated) {
                    setReady(true);
                }

            } catch (err) {
                if (context) {
                    operationalSession.invalidate(context);
                }

                if (!disposed && !invalidated) {
                    setError(
                        err?.message ||
                        "Wallet authentication failed."
                    );
                }
            }
        }

        initialize();

        return () => {
            disposed = true;

            if (context) {
                operationalSession.invalidate(context);
            }

            provider?.removeListener?.(
                "accountsChanged", accountsChanged
            );

            provider?.removeListener?.(
                "disconnect", invalidate
            );
        };
    }, [role, attempt]);

    if (ready) {
        return children;
    }

    return (
        <div className="max-w-xl mx-auto p-8">
            <h2 className="text-xl font-semibold mb-4">
                {role === "author"
                    ? "Author authentication"
                    : "Reviewer authentication"}
            </h2>

            {error ? (
                <>
                    <p role="alert" className="mb-4 text-red-700">
                        {error}
                    </p>

                    <div className="flex gap-4">
                        <button
                            type="button"
                            className="border rounded px-4 py-2"
                            onClick={() => setAttempt(n => n + 1)}
                        >
                            Retry authentication
                        </button>

                        <Link
                            className="underline"
                            to={`/${role}/landing`}
                        >
                            Return to portal
                        </Link>
                    </div>
                </>
            ) : (
                <p role="status">
                    Verifying your registered wallet…
                </p>
            )}
        </div>
    );
}
