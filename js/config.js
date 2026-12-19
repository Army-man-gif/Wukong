/* Site settings for community build submissions. See DEPLOY.md, "Community submissions".
 *
 * SUPABASE_URL / SUPABASE_ANON_KEY: from Supabase > Project Settings > API. The anon key is
 * designed to be public: the database rules (supabase/setup.sql) only let it add pending builds.
 *
 * ADMIN_PIN only hides the Admin tab from casual visitors. It is NOT the security: anyone can
 * read this file. Reading and approving submissions needs the admin token, which lives only in
 * Supabase and in your GitHub secrets, and which you type into the Admin tab.
 */
window.WUKONG_CONFIG = {
  SUPABASE_URL: "https://hscmmjdxenkdfsgbtshj.supabase.co",
  SUPABASE_ANON_KEY: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhzY21tamR4ZW5rZGZzZ2J0c2hqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY1MDc3ODMsImV4cCI6MjExMjA4Mzc4M30.zjVjgI6Dpj79k9SOZGnStWqYbZSfZb1sXQ4qzAFkYcQ",
  ADMIN_PIN: "ADMIN",
  // Where the Guides tab publishes when you connect GitHub on the live site.
  GITHUB_REPO: "Army-man-gif/Wukong",
  GITHUB_BRANCH: "main",
};
