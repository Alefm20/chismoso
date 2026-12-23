"use client";
import { cn } from "@/lib/utils";
import React, { useState, useRef, createContext, useContext } from "react";
import { AnimatePresence, motion } from "motion/react";
import { MenuIcon, XIcon } from "lucide-animated";

/** Minimal shape shared by every lucide-animated icon's ref handle. */
interface AnimatedIconHandle {
  startAnimation?: () => void;
  stopAnimation?: () => void;
}

interface Links {
  label: string;
  href: string;
  icon: React.JSX.Element | React.ReactNode;
}

interface SidebarContextProps {
  open: boolean;
  setOpen: React.Dispatch<React.SetStateAction<boolean>>;
  animate: boolean;
}

const SidebarContext = createContext<SidebarContextProps | undefined>(
  undefined
);

export const useSidebar = () => {
  const context = useContext(SidebarContext);
  if (!context) {
    throw new Error("useSidebar must be used within a SidebarProvider");
  }
  return context;
};

export const SidebarProvider = ({
  children,
  open: openProp,
  setOpen: setOpenProp,
  animate = true,
}: {
  children: React.ReactNode;
  open?: boolean;
  setOpen?: React.Dispatch<React.SetStateAction<boolean>>;
  animate?: boolean;
}) => {
  const [openState, setOpenState] = useState(false);

  const open = openProp !== undefined ? openProp : openState;
  const setOpen = setOpenProp !== undefined ? setOpenProp : setOpenState;

  return (
    <SidebarContext.Provider value={{ open, setOpen, animate: animate }}>
      {children}
    </SidebarContext.Provider>
  );
};

export const Sidebar = ({
  children,
  open,
  setOpen,
  animate,
}: {
  children: React.ReactNode;
  open?: boolean;
  setOpen?: React.Dispatch<React.SetStateAction<boolean>>;
  animate?: boolean;
}) => {
  return (
    <SidebarProvider open={open} setOpen={setOpen} animate={animate}>
      {children}
    </SidebarProvider>
  );
};

export const SidebarBody = (props: React.ComponentProps<typeof motion.div>) => {
  return (
    <>
      <DesktopSidebar {...props} />
      <MobileSidebar {...(props as React.ComponentProps<"div">)} />
    </>
  );
};

export const DesktopSidebar = ({
  className,
  children,
  ...props
}: React.ComponentProps<typeof motion.div>) => {
  const { open, setOpen, animate } = useSidebar();
  const [pinned, setPinned] = useState(false);
  return (
    <>
      <motion.div
        className={cn(
          "h-full px-4 py-4 hidden  md:flex md:flex-col bg-neutral-100 dark:bg-neutral-800 w-[300px] shrink-0",
          className
        )}
        animate={{
          width: animate ? (open ? "300px" : "60px") : "300px",
        }}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => {
          // Chrome applies `pointer-events: none` to the real <html> element
          // while a View Transition is in flight (theme toggle), which forces
          // a hit-test recompute and fires a spurious mouseleave on whatever
          // was under the cursor — even though the mouse never moved. Ignore
          // it while that flag is set; the real mouseleave (if any) fires
          // again once the transition ends.
          if (document.documentElement.dataset.magicuiThemeVt === "active") return;
          if (pinned) return;
          setOpen(false);
        }}
        // Only a click on the rail's own background pins it open — a click
        // bubbling up from a link/button inside (e.target !== currentTarget)
        // should just do its own thing (navigate, open a modal, ...).
        onClick={(e) => {
          if (e.target !== e.currentTarget) return;
          setPinned((prev) => !prev);
          setOpen(true);
        }}
        {...props}
      >
        {children}
      </motion.div>
    </>
  );
};

export const MobileSidebar = ({
  className,
  children,
  ...props
}: React.ComponentProps<"div">) => {
  const { open, setOpen } = useSidebar();
  return (
    <>
      <div
        className={cn(
          "h-10 px-4 py-4 flex flex-row md:hidden  items-center justify-between bg-neutral-100 dark:bg-neutral-800 w-full"
        )}
        {...props}
      >
        <div className="flex justify-end z-20 w-full">
          <MenuIcon
            size={24}
            className="text-neutral-800 dark:text-neutral-200"
            onClick={() => setOpen(!open)}
          />
        </div>
        <AnimatePresence>
          {open && (
            <motion.div
              initial={{ x: "-100%", opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: "-100%", opacity: 0 }}
              transition={{
                duration: 0.3,
                ease: "easeInOut",
              }}
              className={cn(
                "fixed h-full w-full inset-0 bg-white dark:bg-neutral-900 p-10 z-[100] flex flex-col justify-between",
                className
              )}
            >
              <div
                className="absolute right-10 top-10 z-50 text-neutral-800 dark:text-neutral-200"
                onClick={() => setOpen(!open)}
              >
                <XIcon size={24} />
              </div>
              {children}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </>
  );
};

/**
 * Clones `icon` with a ref so the row's hover (not just the small icon
 * itself) can drive the lucide-animated animation: passing a ref disables
 * the icon's own built-in hover trigger, so this is the only trigger.
 */
function useRowIconHover() {
  const iconRef = useRef<AnimatedIconHandle>(null);
  return {
    iconRef,
    rowHandlers: {
      onMouseEnter: () => iconRef.current?.startAnimation?.(),
      onMouseLeave: () => iconRef.current?.stopAnimation?.(),
    },
  };
}

/**
 * Row text that collapses to nothing — instead of spilling past the rail —
 * when the sidebar is collapsed. Must be rendered inside the `Sidebar` tree
 * (it reads `useSidebar()`), which is why it's exported from here rather
 * than used by components that can also render outside a sidebar.
 */
export const SidebarLabel = ({ children }: { children: React.ReactNode }) => {
  const { open, animate } = useSidebar();
  return (
    <motion.span
      animate={{
        display: animate ? (open ? "inline-block" : "none") : "inline-block",
        opacity: animate ? (open ? 1 : 0) : 1,
      }}
      className="text-neutral-700 dark:text-neutral-200 text-sm group-hover/sidebar:translate-x-1 transition duration-150 whitespace-pre inline-block !p-0 !m-0"
    >
      {children}
    </motion.span>
  );
};

export const SidebarLink = ({
  link,
  className,
  ...props
}: {
  link: Links;
  className?: string;
}) => {
  const { iconRef, rowHandlers } = useRowIconHover();
  const icon = React.isValidElement(link.icon)
    ? React.cloneElement(link.icon as React.ReactElement<{ ref?: React.Ref<AnimatedIconHandle> }>, {
        ref: iconRef,
      })
    : link.icon;

  return (
    <a
      href={link.href}
      className={cn(
        "flex items-center justify-start gap-2  group/sidebar py-2",
        className
      )}
      {...rowHandlers}
      {...props}
    >
      {icon}
      <SidebarLabel>{link.label}</SidebarLabel>
    </a>
  );
};

/**
 * Section heading (e.g. "Contenido") that collapses to nothing — instead of
 * clipped text — when the sidebar is collapsed, mirroring `SidebarLink`'s
 * label animation.
 */
export const SidebarSectionLabel = ({ children }: { children: React.ReactNode }) => {
  const { open, animate } = useSidebar();
  const show = animate ? open : true;

  return (
    <AnimatePresence initial={false} mode="wait">
      {show ? (
        <motion.p
          key="label"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.2, ease: "easeInOut" }}
          className="overflow-hidden px-2 text-xs font-semibold tracking-wide whitespace-pre text-neutral-500 uppercase dark:text-neutral-400"
        >
          <span className="block pt-4 pb-1">{children}</span>
        </motion.p>
      ) : (
        <motion.div
          key="divider"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2, ease: "easeInOut" }}
          className="my-2 h-px w-6 self-center bg-neutral-300 dark:bg-neutral-700"
        />
      )}
    </AnimatePresence>
  );
};

/**
 * Row styled exactly like `SidebarLink` (icon + label that collapses with
 * the sidebar) but as a `<button>`, for actions that don't navigate — e.g.
 * opening the logout confirmation dialog.
 */
export const SidebarActionRow = React.forwardRef<
  HTMLButtonElement,
  {
    icon: React.ReactElement;
    label: string;
    className?: string;
  } & React.ComponentPropsWithoutRef<"button">
>(({ icon, label, className, ...props }, ref) => {
  const { iconRef, rowHandlers } = useRowIconHover();
  const iconWithRef = React.cloneElement(
    icon as React.ReactElement<{ ref?: React.Ref<AnimatedIconHandle> }>,
    { ref: iconRef }
  );

  return (
    <button
      ref={ref}
      type="button"
      className={cn(
        "group/sidebar flex w-full items-center justify-start gap-2 py-2 text-left",
        className
      )}
      {...rowHandlers}
      {...props}
    >
      {iconWithRef}
      <SidebarLabel>{label}</SidebarLabel>
    </button>
  );
});
SidebarActionRow.displayName = "SidebarActionRow";
