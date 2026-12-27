import { NavLink } from "@/components/NavLink";
import { can, requireBusiness, type Permission } from "@/lib/session";

/** Website, social media, posts, the AI assistant and the phone line, under one tab with sub-tabs. */
const SUB: [string, string, Permission][] = [
  ["", "Website", "manage_business"],
  ["/posts", "Posts", "manage_social"],
  ["/stats", "Stats", "manage_business"],
  ["/optimize", "Optimize", "manage_business"],
  ["/content", "Website content", "manage_business"],
  ["/photos", "Project photos", "manage_business"],
  ["/assistant", "AI assistant", "manage_business"],
  ["/phone", "Phone & email", "manage_business"],
];

export default async function SocialLayout({ children, params }: { children: React.ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { business: b, user } = await requireBusiness(slug);
  const base = `/b/${b.slug}/social`;
  const tabs = SUB.filter(([, , p]) => can(user, p));
  return (
    <div className="space-y-4">
      {tabs.length > 1 && (
        <nav className="-mx-1 flex gap-1 overflow-x-auto text-sm" aria-label="Social" data-social-tabs>
          {tabs.map(([path, name]) => (
            <NavLink key={name} href={base + path} exact={path === ""} className="shrink-0">{name}</NavLink>
          ))}
        </nav>
      )}
      {children}
    </div>
  );
}
