const ACK_KEY = "raahvue.safetyAck.v1";

export function hasSafetyAck(): boolean {
  try {
    return localStorage.getItem(ACK_KEY) === "1";
  } catch {
    return false;
  }
}

export function mountSafetyGate(onDismiss?: () => void): void {
  const gate = document.getElementById("safetyGate");
  const button = document.getElementById("btnSafetyAck");
  if (!gate || !button) return;
  let accepted = hasSafetyAck();
  const sync = (): void => {
    const open = !accepted;
    for (const node of document.body.children) {
      if (node instanceof HTMLElement && node !== gate) node.inert = open;
    }
    gate.classList.toggle("hidden", !open);
    gate.setAttribute("aria-hidden", open ? "false" : "true");
    document.body.classList.toggle("gate-open", open);
    if (open) button.focus();
    else {
      document.getElementById("btnCamera")?.focus();
      onDismiss?.();
    }
  };
  button.addEventListener("click", () => {
    accepted = true;
    try {
      localStorage.setItem(ACK_KEY, "1");
    } catch {
      /* ignore */
    }
    sync();
  });
  sync();
}

export function mountEyesGuides(): void {
  const template = document.getElementById("eyesTemplate");
  if (!(template instanceof HTMLTemplateElement)) return;
  for (const id of ["eyesLand"]) {
    const host = document.getElementById(id);
    if (!host || host.childElementCount) continue;
    host.appendChild(template.content.cloneNode(true));
  }
}
