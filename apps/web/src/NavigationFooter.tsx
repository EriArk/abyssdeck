import type { NotebookScope } from "@codex-web/shared";
import { ClientPicker, type WorkspaceMode } from "./ClientPicker";
import { openDevices } from "./DeviceWorkspaceHost";
import { Icon } from "./icons";
import { QuickCaptureButton } from "./QuickCaptureHost";
import "./workDevice.css";

export interface WorkDevice {
  canSwitch: boolean;
  server: boolean;
  machineId?: string;
  disabled: boolean;
  toggle: () => void;
}

function WorkDeviceSwitch({ server, disabled, toggle }: WorkDevice) {
  const hint = server ? "Сервер → Компьютер" : "Компьютер → Сервер";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={server}
      className="work-device"
      aria-label="Работать на сервере"
      aria-description={
        server ? "Выбран сервер. Перейти на компьютер" : "Выбран компьютер. Перейти на сервер"
      }
      disabled={disabled}
      title={hint}
      onClick={toggle}
    >
      <span className="work-device-track" aria-hidden="true">
        <Icon name="remote" size={17} />
        <Icon name="server" size={17} />
      </span>
    </button>
  );
}
export function NavigationFooter({
  client,
  onClient,
  onSettings,
  onRemote,
  captureScope,
  workDevice,
  shared = false,
}: {
  client: WorkspaceMode;
  onClient?: (value: WorkspaceMode) => void;
  shared?: boolean;
  onSettings: () => void;
  onRemote?: () => void;
  captureScope: NotebookScope;
  workDevice?: WorkDevice;
}) {
  return (
    <div className="navigation-system-row" data-device-switch={workDevice?.canSwitch || undefined}>
      <button
        type="button"
        className="nav-settings"
        onClick={onSettings}
        aria-label="Настройки"
        title="Настройки"
      >
        <Icon name="settings" size={19} />
        <span className="nav-settings-label">Настройки</span>
      </button>
      {workDevice?.canSwitch && <WorkDeviceSwitch {...workDevice} />}
      <div className="navigation-mode-controls">
        <QuickCaptureButton scope={captureScope} />
        <button
          type="button"
          className="icon-button"
          onClick={() => openDevices(workDevice?.machineId)}
          aria-label="Открыть устройства"
          title="Устройства"
        >
          <Icon name="terminal" />
        </button>
        {onRemote && (
          <button
            type="button"
            className="icon-button nav-remote"
            onClick={onRemote}
            aria-label="Открыть Remote"
            title={workDevice?.server ? "Рабочий стол сервера" : "Remote ПК"}
          >
            <Icon name="remote" />
          </button>
        )}
        {onClient && <ClientPicker value={client} onChange={onClient} shared={shared} />}
      </div>
    </div>
  );
}
