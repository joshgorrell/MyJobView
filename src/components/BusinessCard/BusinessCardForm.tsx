import { notify } from '../../lib/feedback';
import { useState, useEffect, useRef } from 'react';
import { X, Camera, Upload, Trash2 } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { BusinessCard, Profile } from '../../lib/types';
import { useAuth } from '../../contexts/AuthContext';
import { formatPhoneNumber } from '../../lib/utils';

interface BusinessCardFormProps {
  card: BusinessCard | null;
  profiles: Profile[];
  managedUser?: Profile;
  onClose: () => void;
  onSuccess: () => void;
}

export function BusinessCardForm({ card, profiles, managedUser, onClose, onSuccess }: BusinessCardFormProps) {
  const { profile } = useAuth();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const initialPhoto = card ? card.photo_url || '' : managedUser?.avatar_url || '';
  const [formData, setFormData] = useState({
    user_id: card?.user_id || managedUser?.id || '',
    slug: card?.slug || managedUser?.username?.toLowerCase().replace(/[^a-z0-9-]/g, '') || '',
    full_name: card?.full_name || managedUser?.full_name || '',
    title: card?.title || '',
    email: card?.email || managedUser?.email || '',
    phone: card?.phone || '',
    photo_url: initialPhoto,
    bio: card?.bio || '',
    linkedin_url: card?.linkedin_url || '',
    is_active: card?.is_active ?? !managedUser,
  });
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [photoPreview, setPhotoPreview] = useState(initialPhoto);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [showCamera, setShowCamera] = useState(false);
  const [stream, setStream] = useState<MediaStream | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  useEffect(() => {
    return () => {
      if (stream) {
        stream.getTracks().forEach(track => track.stop());
      }
    };
  }, [stream]);

  async function uploadPhoto(file: File) {
    if (!profile) return null;

    setUploading(true);
    try {
      const fileExt = file.name.split('.').pop();
      const fileName = `${profile.id}/${Date.now()}.${fileExt}`;

      const { error: uploadError } = await supabase.storage
        .from('business-card-photos')
        .upload(fileName, file, { upsert: true });

      if (uploadError) throw uploadError;

      const { data } = supabase.storage
        .from('business-card-photos')
        .getPublicUrl(fileName);

      return data.publicUrl;
    } catch (error) {
      console.error('Error uploading photo:', error);
      notify('Failed to upload photo', { theme: 'blue', tone: 'error' });
      return null;
    } finally {
      setUploading(false);
    }
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      notify('Please select an image file', { theme: 'blue', tone: 'warning' });
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      notify('Image must be less than 5MB', { theme: 'blue', tone: 'warning' });
      return;
    }

    const url = await uploadPhoto(file);
    if (url) {
      setFormData(previous => ({ ...previous, photo_url: url }));
      setPhotoPreview(url);
    }
  }

  async function startCamera() {
    try {
      const mediaStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user' },
      });
      setStream(mediaStream);
      setShowCamera(true);
      if (videoRef.current) {
        videoRef.current.srcObject = mediaStream;
      }
    } catch (error) {
      console.error('Error accessing camera:', error);
      notify('Could not access camera. Please check permissions.', { theme: 'blue', tone: 'error' });
    }
  }

  function stopCamera() {
    if (stream) {
      stream.getTracks().forEach(track => track.stop());
      setStream(null);
    }
    setShowCamera(false);
  }

  async function capturePhoto() {
    if (!videoRef.current) return;

    const canvas = document.createElement('canvas');
    canvas.width = videoRef.current.videoWidth;
    canvas.height = videoRef.current.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(videoRef.current, 0, 0);

    canvas.toBlob(async (blob) => {
      if (!blob) return;

      const file = new File([blob], 'camera-photo.jpg', { type: 'image/jpeg' });
      const url = await uploadPhoto(file);
      if (url) {
        setFormData(previous => ({ ...previous, photo_url: url }));
        setPhotoPreview(url);
        stopCamera();
      }
    }, 'image/jpeg', 0.9);
  }

  async function removePhoto() {
    if (!formData.photo_url) return;
    if (managedUser) {
      setFormData(previous => ({ ...previous, photo_url: '' }));
      setPhotoPreview('');
      return;
    }

    try {
      const url = new URL(formData.photo_url);
      const path = url.pathname.split('/business-card-photos/')[1];

      if (path) {
        await supabase.storage
          .from('business-card-photos')
          .remove([path]);
      }
    } catch (error) {
      console.error('Error deleting photo:', error);
    }

    setFormData({ ...formData, photo_url: '' });
    setPhotoPreview('');
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);

    try {
      if (card) {
        let update = supabase.from('business_cards').update({ ...formData, updated_at: new Date().toISOString() }).eq('id', card.id);
        if (managedUser) {
          update = update.eq('user_id', managedUser.id);
          update = card.organization_id == null ? update.is('organization_id', null) : update.eq('organization_id', managedUser.organization_id);
        }
        const { error } = await update.select('id').single();
        if (error) throw error;
      } else {
        const { error } = await supabase.from('business_cards').insert({
          ...formData,
          ...(managedUser && { organization_id: managedUser.organization_id, user_id: managedUser.id }),
        });
        if (error) throw error;
      }

      stopCamera();
      onSuccess();
    } catch (error: any) {
      console.error('Error saving card:', error);
      if (error.message?.includes('duplicate')) {
        notify('A card with this slug already exists. Please choose a different slug.', { theme: 'blue', tone: 'error' });
      } else {
        notify('Failed to save business card. Please try again.', { theme: 'blue', tone: 'error' });
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <dialog ref={dialogRef} aria-labelledby="business-card-editor-title"
      className="fixed inset-0 m-auto h-[100dvh] max-h-none w-full max-w-2xl overflow-hidden border-subtle bg-canvas p-0 text-primary shadow-xl backdrop:bg-black/50 sm:h-auto sm:max-h-[90dvh] sm:rounded-xl sm:border"
      onCancel={event => { event.preventDefault(); if (!loading && !uploading) onClose(); }}>
      <div className="flex h-full max-h-[inherit] flex-col">
        <div className="flex items-center justify-between px-4 py-3 border-b border-subtle flex-shrink-0">
          <h2 id="business-card-editor-title" className="text-lg font-semibold text-primary">
            {card ? 'Edit Business Card' : 'Create Business Card'}
          </h2>
          <button
            type="button"
            aria-label="Close business card editor"
            disabled={loading || uploading}
            onClick={onClose}
            className="p-2 text-gray-400 hover:text-primary hover:bg-elevated rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
          {!managedUser && <div>
            <label className="block text-sm font-medium text-secondary mb-2">
              Assign to User
            </label>
            <select
              value={formData.user_id}
              onChange={(e) => setFormData({ ...formData, user_id: e.target.value })}
              className="w-full px-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-transparent"
            >
              <option value="">Unassigned</option>
              {profiles.map((profile) => (
                <option key={profile.id} value={profile.id}>
                  {profile.full_name} ({profile.email})
                </option>
              ))}
            </select>
          </div>}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-secondary mb-2">
                Full Name *
              </label>
              <input
                type="text"
                required
                value={formData.full_name}
                onChange={(e) => setFormData({ ...formData, full_name: e.target.value })}
                className="w-full px-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-transparent placeholder-gray-500"
                placeholder="John Doe"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-secondary mb-2">
                URL Slug *
              </label>
              <input
                type="text"
                required
                value={formData.slug}
                onChange={(e) => setFormData({ ...formData, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })}
                className="w-full px-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-transparent placeholder-gray-500"
                placeholder="john-doe"
              />
              <p className="text-xs text-muted mt-1">URL: /card/{formData.slug || 'your-slug'}</p>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-secondary mb-2">
              Job Title *
            </label>
            <input
              type="text"
              required
              value={formData.title}
              onChange={(e) => setFormData({ ...formData, title: e.target.value })}
              className="w-full px-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-transparent placeholder-gray-500"
              placeholder="Senior Sales Executive"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-secondary mb-2">
                Email *
              </label>
              <input
                type="email"
                required
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                className="w-full px-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-transparent placeholder-gray-500"
                placeholder="john@electroniclife.com"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-secondary mb-2">
                Phone *
              </label>
              <input
                type="tel"
                required
                value={formData.phone}
                onChange={(e) => {
                  const formatted = formatPhoneNumber(e.target.value);
                  setFormData({ ...formData, phone: formatted });
                }}
                className="w-full px-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-transparent placeholder-gray-500"
                placeholder="(555) 123-4567"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-secondary mb-2">
              Photo
            </label>

            {showCamera ? (
              <div className="space-y-3">
                <div className="relative bg-black rounded-lg overflow-hidden">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    className="w-full max-h-80 object-contain"
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={capturePhoto}
                    disabled={uploading}
                    className="flex-1 px-4 py-2 bg-gradient-to-r from-cyan-500 to-blue-600 text-white rounded-lg hover:shadow-lg transition-all font-medium disabled:opacity-50"
                  >
                    {uploading ? 'Uploading...' : 'Capture Photo'}
                  </button>
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="px-4 py-2 border border-subtle text-secondary rounded-lg hover:bg-elevated transition-colors font-medium"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : photoPreview ? (
              <div className="space-y-3">
                <div className="relative">
                  <img
                    src={photoPreview}
                    alt="Preview"
                    className="w-full h-48 object-cover rounded-lg border border-subtle"
                  />
                  <button
                    type="button"
                    onClick={removePhoto}
                    aria-label="Remove card photo"
                    className="absolute top-2 right-2 p-2 bg-red-500 text-white rounded-lg hover:bg-red-600 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleFileSelect}
                  className="hidden"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploading}
                    className="flex-1 px-4 py-2 bg-surface border border-subtle text-primary rounded-lg hover:bg-elevated transition-colors font-medium disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    <Upload className="w-4 h-4" />
                    {uploading ? 'Uploading...' : 'Upload Photo'}
                  </button>
                  <button
                    type="button"
                    onClick={startCamera}
                    disabled={uploading}
                    className="flex-1 px-4 py-2 bg-surface border border-subtle text-primary rounded-lg hover:bg-elevated transition-colors font-medium disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    <Camera className="w-4 h-4" />
                    Take Photo
                  </button>
                </div>
              </div>
            )}
          </div>

          <div>
            <label className="block text-sm font-medium text-secondary mb-2">
              LinkedIn URL
            </label>
            <input
              type="url"
              value={formData.linkedin_url}
              onChange={(e) => setFormData({ ...formData, linkedin_url: e.target.value })}
              className="w-full px-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-transparent placeholder-gray-500"
              placeholder="https://linkedin.com/in/johndoe"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-secondary mb-2">
              Bio
            </label>
            <textarea
              value={formData.bio}
              onChange={(e) => setFormData({ ...formData, bio: e.target.value })}
              rows={4}
              className="w-full px-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-transparent resize-none placeholder-gray-500"
              placeholder="A brief bio about yourself..."
            />
          </div>

          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              id="is_active"
              checked={formData.is_active}
              onChange={(e) => setFormData({ ...formData, is_active: e.target.checked })}
              className="w-4 h-4 text-purple-600 bg-gray-800 border-subtle rounded focus:ring-purple-500"
            />
            <label htmlFor="is_active" className="text-sm text-secondary">
              Active (card is publicly accessible)
            </label>
          </div>

          <div className="flex gap-3 pt-4">
            <button
              type="button"
              disabled={loading || uploading}
              onClick={onClose}
              className="flex-1 px-4 py-2 border border-subtle text-secondary rounded-lg hover:bg-elevated transition-colors font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading || uploading}
              className="flex-1 px-4 py-2 bg-gradient-to-r from-cyan-500 via-blue-600 to-purple-600 text-white rounded-lg hover:shadow-lg hover:shadow-blue-500/50 transition-all font-medium disabled:opacity-50"
            >
              {loading ? 'Saving...' : card ? 'Update Card' : 'Create Card'}
            </button>
          </div>
        </form>
      </div>
    </dialog>
  );
}

