// Modal sheet for sending a cute Date Invite from an Idea OR countering an existing invite with an alternate date.
import React, { useEffect, useState } from 'react';
import { Heart } from 'lucide-react';
import { api } from '../../services/apiClient';
import type { DatesBundle } from '../../types';
import { Button, Field, Sheet, TextArea, TextInput, useToast } from '../ui';
import { DuoDatePicker } from '../ui/DuoDatePicker';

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

const DEFAULT_NOTE = "I've been wanting to visit this place with you. Can we make this our next date? ❤️";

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

  useEffect(() => {
    if (!open) return;
    setDate(defaultDate);
    setTime(defaultTime || '');
    setNote(mode === 'send' ? DEFAULT_NOTE : '');
  }, [open, mode, defaultDate, defaultTime]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!date) {
      toast('Choose a date first.', 'error');
      return;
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
        toast('Date invite sent ❤️');
      } else if (mode === 'counter' && requestId) {
        next = await api.dates.respondToRequest(requestId, {
          action: 'counter',
          proposedDate: date,
          proposedTime: time.trim() ? time.trim() : null,
          note: note.trim(),
        });
        toast('Suggested another date');
      } else {
        return;
      }
      onBundleChange?.(next);
      onSuccess?.();
      onClose();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not send invite.', 'error');
    } finally {
      setSending(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={mode === 'send' ? 'Ask Your Partner Out' : 'Suggest Another Date'}
      description={ideaTitle}
    >
      <form onSubmit={handleSubmit} className="space-y-4 pb-2">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <DuoDatePicker
            label="Proposed Date"
            value={date}
            onChange={(val) => setDate(val || defaultDate)}
            clearable={false}
          />
          <Field label="Time" optional>
            {(props) => (
              <TextInput {...props} type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            )}
          </Field>
        </div>

        <Field label={mode === 'send' ? 'Personal Note' : 'Message'} optional={mode === 'counter'}>
          {(props) => (
            <TextArea
              {...props}
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={
                mode === 'send'
                  ? DEFAULT_NOTE
                  : 'How about this day instead? I am free after 5!'
              }
              maxLength={500}
            />
          )}
        </Field>

        <Button
          type="submit"
          block
          loading={sending}
          leading={<Heart className="w-4 h-4 fill-current" />}
        >
          {mode === 'send' ? 'Send Date Invite' : 'Send New Date'}
        </Button>
      </form>
    </Sheet>
  );
};
