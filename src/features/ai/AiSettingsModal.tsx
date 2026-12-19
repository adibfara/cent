import { Modal } from '../../shared/ui/Modal';
import { AiSettingsForm } from './AiSettingsForm';

interface AiSettingsModalProps {
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
  reason?: string | null;
  subtitle?: string;
}

export function AiSettingsModal({
  open,
  onClose,
  onSaved,
  reason,
  subtitle = 'Add your own API key for AI transcription and Modern RP feedback',
}: AiSettingsModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Gemini AI Settings"
      subtitle={subtitle}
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
