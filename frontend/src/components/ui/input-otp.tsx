import { forwardRef, type ComponentProps } from "react";
import { OTPInput, REGEXP_ONLY_DIGITS } from "input-otp";

export const InputOTP = forwardRef<HTMLInputElement, Omit<ComponentProps<typeof OTPInput>, "render" | "children">>((props, ref) => (
  <OTPInput ref={ref} pattern={REGEXP_ONLY_DIGITS} containerClassName="auth-otp-container flex gap-2" {...props}
    pasteTransformer={(value) => value.replace(/\D/g, "")}
    render={({ slots }) => <div className="auth-otp-slots flex gap-2" aria-hidden="true">{slots.map((slot, index) => (
      <div key={index} className={`grid h-12 w-10 place-content-center rounded-md border bg-white text-lg ${slot.isActive ? "ring-2 ring-primary" : "border-border"}`}>
        {slot.char ?? (slot.hasFakeCaret ? <span className="h-5 w-px animate-pulse bg-primary" /> : null)}
      </div>
    ))}</div>} />
));
InputOTP.displayName = "InputOTP";
