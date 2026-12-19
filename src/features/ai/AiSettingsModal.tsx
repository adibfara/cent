import { Modal } from '../../shared/ui/Modal';
import { AiSettingsForm } from './AiSettingsForm';

interface AiSettingsModalProps {
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
  reason?: string | null;
}

export function AiSettingsModal({
  open,
  onClose,
  onSaved,
  reason,
}: AiSettingsModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Gemini AI Settings"
      subtitle="Add your own API key to compare recordings against YouTube clips"
    >
      <AiSettingsForm
        errorMessage={reason}
        onSaved={() => {
          onSaved?.();
          onClose();
        }}
      />
    </Modal>
  );
}
