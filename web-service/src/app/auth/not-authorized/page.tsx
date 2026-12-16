import Link from "next/link";
import { ShieldAlert, ArrowLeft } from "lucide-react";

export default function NotAuthorizedPage() {
    return (
        <div className="min-h-screen flex items-center justify-center p-4 bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900">
            <div className="relative w-full max-w-[400px]">
                {/* Glow effect - red tint for error */}
                <div className="absolute -inset-1 bg-gradient-to-r from-red-500 to-orange-500 rounded-2xl blur-lg opacity-30"></div>

                {/* Card */}
                <div className="relative bg-slate-800/90 backdrop-blur-xl rounded-2xl p-8 shadow-2xl border border-slate-700/50 w-full text-center">
                    {/* Icon */}
                    <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-gradient-to-br from-red-500 to-orange-500 mb-4">
                        <ShieldAlert className="w-8 h-8 text-white" />
                    </div>

                    <h1 className="text-2xl font-bold text-white mb-2">Access Denied</h1>
                    <p className="text-slate-400 text-sm mb-6">
                        Your email is not on the approved list.
                        <br />
                        Please contact your flat admin to get access.
                    </p>

                    <Link
                        href="/auth/signin"
                        className="inline-flex items-center justify-center gap-2 bg-slate-700 hover:bg-slate-600 text-white font-medium py-2.5 px-4 rounded-xl transition-all duration-200"
                    >
                        <ArrowLeft className="w-4 h-4" />
                        Try Again
                    </Link>
                </div>
            </div>
        </div>
    );
}
