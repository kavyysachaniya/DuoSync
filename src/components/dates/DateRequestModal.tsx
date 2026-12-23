// Clean Date Request modal for proposing a date or suggesting an alternate date.
import React, { useEffect, useRef, useState } from 'react';
import { api } from '../../services/apiClient';
import type { DatesBundle } from '../../types';
import { Field, FoldSend, type FoldSendHandle, Sheet, TextArea, useToast } from '../ui';
import { DuoDatePicker } from '../ui/DuoDatePicker';
import { DuoTimeField } from '../ui/DuoTimeField';

interface DateRequestModalProps {
  open: boolean;
  mode: 'send' | 'counter';
  ideaTitle: string;
  ideaId?: string;
  requestId?: string;
  defaultDate: string;
  defaultTime?: string | null;
  onClose: () => void;
  onBundleChange?: (bundle: DatesBundle) => void;
  onSuccess?: () => void;
}

const DEFAULT_NOTE = "I've been wanting to visit this place with you. Can we make this our next date?";

export const DateRequestModal: React.FC<DateRequestModalProps> = ({
  open,
  mode,
  ideaTitle,
  ideaId,
  requestId,
  defaultDate,
  defaultTime,
  onClose,
  onBundleChange,
  onSuccess,
}) => {
  const toast = useToast();
  const [date, setDate] = useState(defaultDate);
  const [time, setTime] = useState(defaultTime || '');
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const foldRef = useRef<FoldSendHandle>(null);

  useEffect(() => {
    if (!open) return;
    setDate(defaultDate);
    setTime(defaultTime || '');
    setNote(mode === 'send' ? DEFAULT_NOTE : '');
  }, [open, mode, defaultDate, defaultTime]);

  const submitSend = async () => {
    if (!date) {
      toast('Choose a date first.', 'error');
      throw new Error('Choose a date first.');
    }
    setSending(true);
    try {
      let next: DatesBundle;
      if (mode === 'send' && ideaId) {
        next = await api.dates.sendIdeaRequest(ideaId, {
          proposedDate: date,
          proposedTime: time.trim() ? time.trim() : null,
          message: note.trim() || DEFAULT_NOTE,
        });
        toast('Date invite sent');
      } else if (mode === 'counter' && requestId) {
        next = await api.dates.respondToRequest(requestId, {
          action: 'counter',
          proposedDate: date,
          proposedTime: time.trim() ? time.trim() : null,
          note: note.trim(),
        });
        toast('Suggested another date');
      } else {
        throw new Error('Missing date request target.');
      }
      onBundleChange?.(next);
      onSuccess?.();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not send invite.', 'error');
      throw err;
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    foldRef.current?.trigger();
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      dismissible={!sending}
      title={mode === 'send' ? 'Invite Partner' : 'Suggest Another Date'}
      description={ideaTitle}
    >
      <form onSubmit={handleSubmit} className="space-y-4 pb-2">
        <div className="grid grid-cols-2 gap-3">
          <DuoDatePicker
            label="Proposed Date"
            value={date}
            onChange={(val) => setDate(val || defaultDate)}
            clearable={false}
            hideRawValue
          />
          <DuoTimeField
            label="Time"
            value={time}
            onChange={setTime}
            optional
          />
        </div>

        <Field label={mode === 'send' ? 'Note' : 'Message'} optional={mode === 'counter'}>
          {(props) => (
            <TextArea
              {...props}
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={
                mode === 'send'
                  ? DEFAULT_NOTE
                  : 'How about this day instead? Free after 5!'
              }
              maxLength={500}
            />
          )}
        </Field>

        <FoldSend
          ref={foldRef}
          type="submit"
          block
          label={mode === 'send' ? 'Send Date Invite' : 'Send New Date'}
          pendingLabel="Sending"
          successLabel="Sent"
          onSend={submitSend}
          onSuccess={() => {
            window.setTimeout(onClose, 420);
          }}
        />
      </form>
    </Sheet>
  );
};
