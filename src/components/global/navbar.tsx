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
              "flex shrink-0 items-center w-[30%]",
              hideLinks ? "pl-2 xl:pl-4" : "",
            )}
          >
            <Link href="/" className="flex items-center gap-2">
              <Image src="/logo.png" alt="Logo" width={72} height={72} />
              <h1 className="text-[2.1rem] font-bold leading-none">FiveHive</h1>
            </Link>
          </div>

          {!hideLinks && (
            <div className="hidden flex-1 shrink-0 justify-center items-center gap-6 lg:flex">
              {links.map((link) => (
                <NavbarLink key={link.name} href={link.href}>
                  {link.name}
                </NavbarLink>
              ))}
            </div>
          )}

          <div className="ml-auto flex shrink-0 items-center justify-end gap-4 w-[30%]">
            {user ? (
              <SignedInPfp />
            ) : (
              <>
                <NavbarLink href={getAuthHref("/signup", pathname)}>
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

        <MobileNavbar />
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
export default Navbar;
