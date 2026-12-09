"use client";
import Image from "next/image";
import Link from "next/link";
import { buttonVariants } from "../ui/button";
import { cn } from "@/lib/utils";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { MenuIcon } from "lucide-react";
import SignedInPfp from "../login/SignedInPfp";
import { useUser } from "../hooks/UserContext";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { getAuthHref } from "@/lib/redirect";
import ThemeToggle from "./ThemeToggle";

const GITHUB_REPO_URL = "https://github.com/AP-Students/website";

const links = [
  {
    name: "Dashboard",
    href: "/dashboard",
  },
  {
    name: "library",
    href: "/library",
  },
  {
    name: "Practice",
    href: "/peer-grading",
  },
  {
    name: "guides",
    href: "/guides",
  },
  {
    name: "Contribute",
    href: "/apply",
  },
  {
    name: "Leaderboard",
    href: "/dashboard#leaderboard",
  },
];

const Navbar = ({
  hideLinks,
  className,
}: {
  hideLinks?: boolean;
  className?: string;
}) => {
  const { user } = useUser();
  // Signing in from here comes back to this page rather than the homepage.
  const pathname = usePathname();

  const [atTopOfPage, setAtTopOfPage] = useState(true);

  useEffect(() => {
    const handleScroll = () => {
      if (window.pageYOffset > 0) {
        setAtTopOfPage(false);
      } else {
        setAtTopOfPage(true);
      }
    };

    window.addEventListener("scroll", handleScroll);

    return () => {
      window.removeEventListener("scroll", handleScroll);
    };
  }, []);

  return (
    <>
      <div
        className={cn(
          "sticky top-0 z-40 hidden w-full bg-background/95 py-2 backdrop-blur transition-shadow md:flex",
          !atTopOfPage && "shadow-lg",
          className,
        )}
      >
        <div className="mx-auto flex w-full max-w-[92rem] items-center gap-3 px-4 lg:gap-5 xl:px-8">
          <div
            className={cn(
              "flex shrink-0 items-center",
              hideLinks ? "pl-2 xl:pl-4" : "",
            )}
          >
            <Link href="/" className="flex items-center gap-2">
              <Image src="/logo.png" alt="Logo" width={72} height={72} />
              <h1 className="text-[2.1rem] font-bold leading-none">FiveHive</h1>
            </Link>
          </div>

          {!hideLinks && (
            <div className="hidden min-w-0 flex-1 items-center justify-center gap-3 lg:flex xl:gap-6">
              {links.map((link) => (
                <NavbarLink key={link.name} href={link.href}>
                  {link.name}
                </NavbarLink>
              ))}
            </div>
          )}

          <div className="ml-auto flex shrink-0 items-center justify-end gap-4 w-[30%]">
            <ThemeToggle />
            <GitHubStarButton />
            {user ? (
              <SignedInPfp />
            ) : (
              <>
                <NavbarLink
                  href={getAuthHref("/signup", pathname)}
                  className="whitespace-nowrap"
                >
                  Sign up
                </NavbarLink>

                <Link
                  href={getAuthHref("/login", pathname)}
                  className={cn(
                    buttonVariants({ variant: "default" }),
                    "text-md px-5 font-semibold",
                  )}
                >
                  Log in
                </Link>
              </>
            )}
          </div>
        </div>
      </div>

      <div
        className={cn(
          "flex w-full items-center justify-between py-2 pl-4 pr-6 md:hidden",
          className,
        )}
      >
        <Link className="flex items-center gap-2 sm:pl-6" href="/">
          <Image src="/logo.png" alt="Logo" width={80} height={80} />
          <h1 className="text-4xl font-bold">FiveHive</h1>
        </Link>

        <div className="flex items-center gap-2">
          <ThemeToggle />
          <MobileNavbar />
        </div>
      </div>
    </>
  );
};

const MobileNavbar = () => {
  const { user } = useUser();
  const pathname = usePathname();

  return (
    <>
      <Sheet>
        <SheetTrigger>
          <MenuIcon className="opacity-70" />
        </SheetTrigger>
        <SheetContent className="flex flex-col bg-primary-foreground">
          <SheetHeader>
            <SheetTitle className="flex w-full">
              <SheetTrigger asChild>
                <Link className="flex items-center gap-2" href={"/"}>
                  <Image src="/logo.png" alt="Logo" width={75} height={75} />
                  <h1 className="text-3xl font-bold">FiveHive</h1>
                </Link>
              </SheetTrigger>
            </SheetTitle>
          </SheetHeader>
          <div className="mt-4 flex grow flex-col gap-2">
            {links.map((link) => (
              <div key={link.name}>
                <SheetTrigger asChild>
                  <NavbarLink href={link.href} isMobile={true}>
                    {link.name}
                  </NavbarLink>
                </SheetTrigger>
              </div>
            ))}

            {user ? (
              <SignedInPfp mobile />
            ) : (
              <>
                <Link
                  href={getAuthHref("/signup", pathname)}
                  className={buttonVariants({ variant: "outline" })}
                >
                  Sign up
                </Link>
                <Link
                  href={getAuthHref("/login", pathname)}
                  className={buttonVariants({ variant: "default" })}
                >
                  Log in
                </Link>
              </>
            )}

            <GitHubStarButton mobile className="mt-auto" />
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
};

const NavbarLink = ({
  children,
  href,
  isMobile = false,
  className,
}: {
  children: React.ReactNode;
  href: string;
  isMobile?: boolean;
  className?: string;
}) => {
  return (
    <Link
      href={href}
      className={cn(
        "capitalize opacity-70 transition-all ease-in-out hover:text-primary",
        !isMobile && "scale-100 hover:scale-105",
        className,
      )}
    >
      {children}
    </Link>
  );
};

// Links to the repo so visitors can star it. On desktop below the xl
// breakpoint only the GitHub icon is visible, so the navbar does not crowd;
// screen readers always hear the full "Star on GitHub".
const GitHubStarButton = ({
  mobile = false,
  className,
}: {
  mobile?: boolean;
  className?: string;
}) => {
  return (
    <a
      href={GITHUB_REPO_URL}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        buttonVariants({ variant: "outline" }),
        "gap-2",
        !mobile && "w-10 px-0 xl:w-auto xl:px-4",
        className,
      )}
    >
      <GitHubMark className="h-4 w-4" />
      {/* not-sr-only resets white-space, so keep the label on one line. */}
      <span
        className={
          mobile ? undefined : "sr-only xl:not-sr-only xl:whitespace-nowrap"
        }
      >
        Star on GitHub
      </span>
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
};

// GitHub's logo. Inline because the lucide-react Github icon is deprecated.
const GitHubMark = ({ className }: { className?: string }) => {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z" />
    </svg>
  );
};
export default Navbar;
