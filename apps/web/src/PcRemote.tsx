import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons";
import { Remote } from "./Remote";
import type { Machine, Project } from "./types";

function remoteTarget({ id, machineId }: Project) {
  return { id, machineId };
}

export function PcRemote({
  projects,
  machines,
  projectId,
  threadId,
  onClose,
  onSettings,
  onSnapshot,
}: {
  projects: Project[];
  machines: Machine[];
  projectId: string;
  threadId: string;
  onClose: () => void;
  onSettings: () => void;
  onSnapshot: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const choices = projects.filter(
    (p) =>
      !p.serverArchived &&
      !p.deleted &&
      !p.archived &&
      p.remoteAvailable &&
      machines.some(
        (m) => m.id === p.machineId && (m.type === "ssh-windows" || m.type === "ssh-linux"),
      ),
  );
  const byMachine = choices
    .filter((p, i) => choices.findIndex((c) => c.machineId === p.machineId) === i)
    .map((p) => choices.find((c) => c.id === projectId && c.machineId === p.machineId) ?? p);
  // A project reassigned while this dialog is open must not select a different PC.
  const [selected, setSelected] = useState(() =>
    byMachine.length === 1 && byMachine[0] ? remoteTarget(byMachine[0]) : undefined,
  );
  const target = choices.find((p) => p.id === selected?.id && p.machineId === selected.machineId);
  const [, setImmersive] = useState(false);
  useEffect(() => {
    const focus = document.activeElement;
    dialog.current?.showModal();
    dialog.current?.focus({ preventScroll: true });
    return () => {
      if (focus instanceof HTMLElement && focus.isConnected) focus.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      tabIndex={-1}
      className="pc-remote-dialog"
      aria-label="Remote ПК"
      onCancel={onClose}
    >
      {target ? (
        <Remote
          projectId={target.id}
          machineName={target.machineName}
          threadId={target.id === projectId ? threadId : ""}
          visible
          available
          onBack={onClose}
          onCollapse={onClose}
          onSnapshot={onSnapshot}
          onImmersiveChange={setImmersive}
        />
      ) : (
        <div className="remote-welcome">
          <div className="remote-card">
            <div className="remote-control-heading">
              <h2>{byMachine.length ? "Выбери компьютер" : "Remote ПК пока не настроен"}</h2>
              <button
                type="button"
                className="remote-fab"
                aria-label="Назад к чату"
                title="Назад к чату"
                onClick={onClose}
              >
                <Icon name="close" />
              </button>
            </div>
            <div className="remote-panel-body">
              {byMachine.map((p) => {
                const machine = machines.find((m) => m.id === p.machineId);
                const platform = machine?.type === "ssh-windows" ? "Windows" : "Linux";
                const context = [platform, p.name].filter(Boolean).join(" · ");
                return (
                  <button
                    type="button"
                    className="remote-host"
                    key={p.machineId}
                    aria-label={p.machineName}
                    aria-description={context}
                    title={p.machineName}
                    onClick={() => setSelected(remoteTarget(p))}
                  >
                    <Icon name={p.ownerServer ? "server" : "remote"} />
                    <span>
                      <strong>{p.machineName}</strong>
                      <small title={context}>{context}</small>
                    </span>
                    <Icon name="chevron" size={16} />
                  </button>
                );
              })}
              {!byMachine.length && (
                <button type="button" className="secondary" onClick={onSettings}>
                  <Icon name="settings" size={18} />
                  Открыть подключения
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </dialog>
  );
}
