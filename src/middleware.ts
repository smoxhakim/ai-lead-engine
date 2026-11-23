import { withAuth } from "next-auth/middleware";

// Redirects signed-out visitors on dashboard pages to /login. API routes are not
// matched here: they return 401/403 JSON themselves via requireApiContext(), and
// every page/route re-checks the session server-side (defense in depth).
export default withAuth({ pages: { signIn: "/login" } });

export const config = {
  matcher: ["/", "/leads/:path*", "/sources/:path*"],
};
