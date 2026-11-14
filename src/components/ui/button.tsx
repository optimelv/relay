import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cn } from "../../lib/utils"

type ButtonVariant = "default" | "outline" | "ghost" | "destructive" | "secondary" | "link";
type ButtonSize = "default" | "xs" | "sm" | "lg" | "icon" | "icon-xs" | "icon-sm" | "icon-lg";
const buttonVariants = ({ variant = "default", size = "default", className }: { variant?: ButtonVariant; size?: ButtonSize; className?: string } = {}) => cn(
  "group/button select-none disabled:pointer-events-none",
  variant !== "ghost" && variant !== "link" && "button",
  variant === "default" && "primary",
  variant === "outline" && "quiet",
  variant === "destructive" && "destructive",
  `button-${variant} button-${size}`,
  className,
);

function Button({
  className,
  variant = "default",
  size = "default",
  ...props
}: ButtonPrimitive.Props & { variant?: ButtonVariant; size?: ButtonSize }) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={(state) => cn(buttonVariants({ variant, size }), typeof className === "function" ? className(state) : className)}
      {...props}
    />
  )
}

export { Button, buttonVariants }
