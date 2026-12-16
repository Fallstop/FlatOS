import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import { DrizzleAdapter } from "@auth/drizzle-adapter";
import { db } from "@/lib/db";
import { eq } from "drizzle-orm";
import { users } from "@/lib/db/schema";

// Check if a user is whitelisted (exists in our users table)
async function isWhitelisted(email: string): Promise<boolean> {
    const normalized = email.trim().toLowerCase();
    const adminEmail = process.env.ADMIN_USER?.trim().toLowerCase();

    // Admin is always allowed
    if (adminEmail && normalized === adminEmail) {
        return true;
    }

    // Check if user exists in database
    const existingUsers = await db
        .select()
        .from(users)
        .where(eq(users.email, normalized))
        .limit(1);

    return existingUsers.length > 0;
}

export const { handlers, signIn, signOut, auth } = NextAuth({
    trustHost: true,
    adapter: DrizzleAdapter(db),
    providers: [
        Google({
            clientId: process.env.GOOGLE_CLIENT_ID!,
            clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
            allowDangerousEmailAccountLinking: true,
        }),
    ],
    callbacks: {
        async signIn({ user, account, profile }) {
            if (!user.email) {
                return false;
            }

            // Ensure Google email is verified
            if (account?.provider === "google") {
                if (!profile?.email_verified) {
                    return false;
                }
            }

            const whitelisted = await isWhitelisted(user.email);
            if (!whitelisted) {
                return "/auth/not-authorized";
            }

            // Update emailVerified for existing users who haven't signed in yet
            // This handles pre-created flatmate accounts
            if (account?.provider === "google" && profile?.email_verified) {
                const normalizedEmail = user.email.trim().toLowerCase();
                const existingUser = await db
                    .select()
                    .from(users)
                    .where(eq(users.email, normalizedEmail))
                    .limit(1);

                if (existingUser.length > 0 && existingUser[0].emailVerified === null) {
                    await db
                        .update(users)
                        .set({ 
                            emailVerified: new Date(),
                            name: existingUser[0].name || profile.name || null,
                            image: profile.picture || null,
                        })
                        .where(eq(users.id, existingUser[0].id));
                }
            }

            return true;
        },
        async session({ session }) {
            if (session.user?.email) {
                const normalizedEmail = session.user.email.trim().toLowerCase();
                const dbUsers = await db
                    .select()
                    .from(users)
                    .where(eq(users.email, normalizedEmail))
                    .limit(1);

                if (dbUsers.length > 0) {
                    session.user.id = dbUsers[0].id;
                    session.user.role = dbUsers[0].role;
                } else {
                    // User was removed from the flatmate whitelist: clear id/role
                    // so downstream authorization checks reject the stale JWT.
                    session.user.id = "";
                    session.user.role = "user";
                }
            }
            return session;
        },
    },
    events: {
        async createUser({ user }) {
            const adminEmail = process.env.ADMIN_USER?.trim().toLowerCase();
            if (user.email && adminEmail && user.email.trim().toLowerCase() === adminEmail) {
                await db
                    .update(users)
                    .set({ role: "admin" })
                    .where(eq(users.email, user.email));
            }
        },
    },
    pages: {
        signIn: "/auth/signin",
        error: "/auth/error",
    },
    session: {
        strategy: "jwt",
    },
});
