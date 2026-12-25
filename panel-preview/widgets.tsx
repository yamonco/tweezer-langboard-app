// The widgets a Langboard host hands its app panels, written here for check.mjs.
//
// A host publishes one module for panels — React with one runtime, the form controls of
// its design system and a mount helper — under fixed names, and names its address in
// /panel-sdk-resources.json. This follows that contract so the package's panel can be
// exercised when the host's own module is missing names. It is not the host's code: it
// borrows only the class names its stylesheet already knows.
import * as React from "react";
import { createRoot } from "react-dom/client";

export { React, createRoot };

type ClassName = { className?: string };
type Variant = "default" | "secondary" | "destructive" | "success" | "outline";
type Size = "sm" | "md" | "lg";

const styled = (base: string, className?: string) => (className ? `${base} ${className}` : base);
const variant = (variants: Record<Variant, string>, name: Variant = "default") => variants[name] ?? variants.default;

const BADGE_VARIANTS: Record<Variant, string> = {
  default: "border-transparent bg-muted text-foreground hover:bg-accent",
  secondary: "border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/80",
  destructive: "border-transparent bg-destructive text-destructive-foreground hover:bg-destructive/80",
  success: "border-transparent bg-green-700 text-white hover:bg-green-700/90",
  outline: "text-foreground",
};

export interface BadgeProps extends ClassName, React.HTMLAttributes<HTMLDivElement> {
  variant?: Variant;
}

export function Badge({ className, variant: name = "default", ...props }: BadgeProps) {
  return <div className={styled(`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${variant(BADGE_VARIANTS, name)}`, className)} {...props} />;
}

const BUTTON_VARIANTS: Record<Variant, string> = {
  default: "border-transparent bg-primary text-primary-foreground hover:bg-primary/90",
  secondary: "border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/80",
  destructive: "border-transparent bg-destructive text-destructive-foreground hover:bg-destructive/90",
  success: "border-transparent bg-green-700 text-white hover:bg-green-700/90",
  outline: "border-border bg-transparent text-foreground hover:bg-muted",
};
const BUTTON_SIZES: Record<Size, string> = { sm: "h-8 px-2.5 text-xs", md: "h-9 px-4 text-sm", lg: "h-10 px-6 text-base" };

export interface ButtonProps extends ClassName, React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
}

export function Button({ className, variant: name = "default", size = "md", type = "button", ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={styled(
        `inline-flex items-center justify-center gap-1 rounded-md border font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-ring disabled:pointer-events-none disabled:opacity-50 ${BUTTON_SIZES[size]} ${variant(BUTTON_VARIANTS, name)}`,
        className
      )}
      {...props}
    />
  );
}

const FIELD = "flex w-full rounded-md border border-border bg-transparent px-3 py-1 text-sm shadow-sm transition-colors placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

export interface InputProps extends ClassName, React.InputHTMLAttributes<HTMLInputElement> {}

export function Input({ className, ...props }: InputProps) {
  return <input className={styled(`${FIELD} h-9`, className)} {...props} />;
}

export interface TextareaProps extends ClassName, React.TextareaHTMLAttributes<HTMLTextAreaElement> {}

export function Textarea({ className, ...props }: TextareaProps) {
  return <textarea className={styled(`${FIELD} min-h-16`, className)} {...props} />;
}

export function mount(element: Element, content: React.ReactNode) {
  const root = createRoot(element);
  root.render(content);
  return () => root.unmount();
}

export interface NoteOptions {
  label: string;
  saveLabel: string;
  status?: string;
  value?: string;
  onSave: (value: string) => void;
}

function Note({ label, saveLabel, status, value = "", onSave }: NoteOptions) {
  const [draft, setDraft] = React.useState(value);
  const id = React.useId();
  return (
    <form
      className="flex flex-col gap-3 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(draft);
      }}
    >
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      <Textarea id={id} value={draft} onChange={(event) => setDraft(event.target.value)} />
      {status && <Badge variant="secondary">{status}</Badge>}
      <Button type="submit">{saveLabel}</Button>
    </form>
  );
}

export function mountNote(element: Element, options: NoteOptions) {
  return mount(element, <Note {...options} />);
}
