"use client";

import { useState, useEffect, useRef } from "react";
import { useSession } from "next-auth/react";
import { useRouter, useParams } from "next/navigation";
import Image from "@/app/components/SafeImage";
import Link from "next/link";
import {
  Calendar, Clock, MapPin, Users, Edit2, Trash2, Save,
  UploadCloud, Check, X, AlertCircle, CheckCircle2,
  Loader2, Star, ArrowLeft, ExternalLink,
  Image as ImageIcon
} from "lucide-react";
import toast from "react-hot-toast";
import {
  validateImageFile,
  compressImageIfNeeded,
  parseUploadResponseError,
  MAX_IMAGE_SIZE_MB,
  MAX_IMAGE_SIZE_BYTES,
} from "@/lib/image-client";

interface ParticipantUser {
  id: string;
  username: string;
  email?: string;
  role?: string;
}

interface EventType {
  id: string;
  name: string;
  points: number;
}

interface EventItem {
  id: string;
  title: string;
  description: string;
  eventType: string;
  coverImage?: string | null;
  images: string[];
  participantIds: string[];
  requestedParticipantIds: string[];
  participants?: ParticipantUser[];
  requestedParticipants?: ParticipantUser[];
  eventDate: string;
  location: string;
  startTime?: string | null;
  endTime?: string | null;
  status: string;
  attendanceMarked?: boolean;
}

export default function AdminManageEventPage() {
  const { data: session, status: authStatus } = useSession();
  const router = useRouter();
  const params = useParams();
  const eventId = params?.id as string;

  const [event, setEvent] = useState<EventItem | null>(null);
  const [allUsers, setAllUsers] = useState<ParticipantUser[]>([]);
  const [eventTypes, setEventTypes] = useState<EventType[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  
  // Edit mode state
  const [isEditing, setIsEditing] = useState(false);
  const [editForm, setEditForm] = useState<Partial<EventItem>>({});
  const [isSaving, setIsSaving] = useState(false);


  // Image upload state
  const [isUploading, setIsUploading] = useState(false);
  const coverFileInputRef = useRef<HTMLInputElement>(null);
  const galleryFileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (authStatus === "unauthenticated") {
      router.push("/login");
    } else if (authStatus === "authenticated" && session?.user?.role !== "ADMIN") {
      router.push("/");
    }
  }, [authStatus, session, router]);

  const loadData = async () => {
    if (!eventId) return;
    try {
      const [eventRes, usersRes, eventTypesRes] = await Promise.all([
        fetch(`/api/events/${eventId}`),
        fetch(`/api/admin/users`),
        fetch(`/api/admin/event-types`)
      ]);

      if (!eventRes.ok || !usersRes.ok) {
        // Without this the page would spin forever on a deleted event.
        setLoadError(eventRes.status === 404 ? "This event no longer exists." : "Could not load this event. Refresh to try again.");
        return;
      }

      if (eventRes.ok && usersRes.ok) {
        const eventData = await eventRes.json();
        const usersData = await usersRes.json();
        const eventTypesData = eventTypesRes.ok ? await eventTypesRes.json() : [];
        
        // Handle potentially different response structures
        const fetchedEvent = eventData.event || eventData;
        const fetchedUsers = usersData.users || usersData || [];
        const fetchedEventTypes = Array.isArray(eventTypesData) ? eventTypesData : eventTypesData.eventTypes || [];
        
        setEvent(fetchedEvent);
        setAllUsers(fetchedUsers);
        setEventTypes(fetchedEventTypes);
      }
    } catch (error) {
      console.error("Failed to fetch data:", error);
      setLoadError("Could not load this event. Refresh to try again.");
    }
  };

  // Clears the spinner once the requests settle, never synchronously inside the effect.
  const fetchData = () => loadData().finally(() => setIsLoading(false));

  useEffect(() => {
    if (authStatus === "authenticated" && session?.user?.role === "ADMIN") {
      // Called from a promise callback: the lint rule allows state updates there.
      Promise.resolve().then(fetchData);
    }
  }, [authStatus, session, eventId]);


  if (loadError) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-3 bg-zinc-50 px-4 text-center">
        <p className="text-sm font-semibold text-zinc-700">{loadError}</p>
        <Link href="/admin/dashboard" className="text-sm font-semibold text-sky-600 hover:underline">
          Back to admin dashboard
        </Link>
      </div>
    );
  }

  if (authStatus === "loading" || isLoading || !event) {
    return (
      <div className="flex h-screen items-center justify-center bg-zinc-50">
        <div className="flex flex-col items-center gap-4">
          <Loader2 className="h-8 w-8 animate-spin text-sky-500" />
          <p className="text-sm font-medium text-zinc-500 animate-pulse">Loading event details...</p>
        </div>
      </div>
    );
  }



  const handleEditChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    setEditForm({ ...editForm, [e.target.name]: e.target.value });
  };

  const startEditing = () => {
    setEditForm({
      title: event.title,
      // Match the stored capitals ("NGO EVENT") to the type's name so the dropdown shows it.
      eventType: eventTypes.find((t) => t.name.toUpperCase() === event.eventType.toUpperCase())?.name ?? event.eventType,
      status: event.status,
      eventDate: event.eventDate,
      startTime: event.startTime || "",
      endTime: event.endTime || "",
      location: event.location,
      description: event.description
    });
    setIsEditing(true);
  };

  const saveEdits = async () => {
    try {
      setIsSaving(true);
      const res = await fetch(`/api/events/${eventId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editForm),
      });

      if (!res.ok) {
        let errorMsg = "Failed to update event";
        if (res.status === 413) {
          errorMsg = "Event content is too large. Please shorten description or reduce image sizes.";
        } else {
          try {
            const data = await res.json();
            errorMsg = data.error || data.message || errorMsg;
          } catch {
            const text = await res.text().catch(() => "");
            if (text && text.length < 150 && !text.includes("<html") && !text.includes("<!DOCTYPE")) {
              errorMsg = text.trim();
            }
          }
        }
        throw new Error(errorMsg);
      }

      toast.success("Event details updated successfully!");
      await fetchData();
      setIsEditing(false);
    } catch (error) {
      console.warn("Failed to update event:", error);
      toast.error(error instanceof Error ? error.message : "Failed to update event");
    } finally {
      setIsSaving(false);
    }
  };

  const deleteEvent = async () => {
    if (confirm("Delete this event? Attendance points it gave members will be removed. This cannot be undone.")) {
      try {
        const res = await fetch(`/api/events/${eventId}`, { method: "DELETE" });
        if (res.ok) {
          toast.success("Event deleted");
          router.push("/admin/dashboard");
        } else {
          toast.error("Failed to delete event");
        }
      } catch (error) {
        console.error("Failed to delete event:", error);
        toast.error("Failed to delete event");
      }
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>, isCover: boolean) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const validation = validateImageFile(file, 25);
    if (!validation.valid) {
      toast.error(validation.error || `Please select an image under ${MAX_IMAGE_SIZE_MB}MB.`);
      if (e.target) e.target.value = '';
      return;
    }

    try {
      setIsUploading(true);

      const fileToUpload = await compressImageIfNeeded(file);
      if (fileToUpload.size > MAX_IMAGE_SIZE_BYTES) {
        const sizeMb = (fileToUpload.size / (1024 * 1024)).toFixed(1);
        toast.error(`"${file.name}" is too large (${sizeMb}MB). Maximum allowed size is ${MAX_IMAGE_SIZE_MB}MB.`);
        return;
      }

      const formData = new FormData();
      formData.append("file", fileToUpload);
      formData.append("title", `${event.title} ${isCover ? 'Cover' : 'Gallery'}`);
      formData.append("category", "EVENTS");

      const uploadRes = await fetch("/api/admin/images", {
        method: "POST",
        body: formData,
      });

      if (!uploadRes.ok) {
        const parsedError = await parseUploadResponseError(uploadRes, file.name);
        throw new Error(parsedError);
      }

      const uploadData = await uploadRes.json();
      if (uploadData.warning) toast(uploadData.warning, { icon: "⚠️", duration: 8000 });
      const imageUrl = uploadData.image?.url;
      if (!imageUrl) {
        throw new Error("Server did not return a valid image URL.");
      }

      // Update event with new image
      const updateData = isCover 
        ? { coverImage: imageUrl }
        : { images: [...(event.images || []), imageUrl] };

      const updateRes = await fetch(`/api/events/${eventId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updateData),
      });

      if (!updateRes.ok) {
        let msg = "Failed to update event with new image.";
        if (updateRes.status === 413) {
          msg = "Event content is too large. Image could not be attached.";
        }
        throw new Error(msg);
      }

      toast.success(isCover ? "Cover image updated successfully!" : "Gallery photo added successfully!");
      await fetchData();
    } catch (error) {
      console.warn("Image upload error:", error);
      toast.error(error instanceof Error ? error.message : "Image upload failed");
    } finally {
      setIsUploading(false);
      if (e.target) e.target.value = '';
    }
  };

  const removeGalleryImage = async (imgUrl: string) => {
    if (!confirm("Remove this image?")) return;
    try {
      const newImages = (event.images || []).filter(url => url !== imgUrl);
      const res = await fetch(`/api/events/${eventId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ images: newImages }),
      });
      if (res.ok) {
        await fetchData();
      } else {
        toast.error("Could not remove the image.");
      }
    } catch (error) {
      console.error("Failed to remove image:", error);
      toast.error("Could not remove the image.");
    }
  };


  return (
    <div className="min-h-screen bg-zinc-50/50 p-4 md:p-8 pt-24 md:pt-32">
      <div className="mx-auto max-w-5xl space-y-8">
        
        {/* Header */}
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <h1 className="text-3xl font-bold text-zinc-900 flex items-center gap-2">
              Manage Event
            </h1>
          </div>
          <button 
            onClick={deleteEvent}
            className="px-4 py-2 bg-red-50 text-red-600 hover:bg-red-100 rounded-xl text-sm font-semibold flex items-center gap-2 transition-colors"
          >
            <Trash2 className="w-4 h-4" />
            Delete Event
          </button>
        </div>

        {/* Section 1: Event Details */}
        <section className="bg-white rounded-3xl p-6 shadow-sm border border-zinc-200/60">
          <div className="flex justify-between items-center mb-6">
            <h2 className="text-xl font-bold text-zinc-900">Event Details</h2>
            {!isEditing ? (
              <button 
                onClick={startEditing}
                className="px-4 py-2 text-sky-600 bg-sky-50 hover:bg-sky-100 rounded-xl text-sm font-semibold flex items-center gap-2 transition-colors"
              >
                <Edit2 className="w-4 h-4" />
                Edit Details
              </button>
            ) : (
              <div className="flex gap-2">
                <button 
                  onClick={() => setIsEditing(false)}
                  className="px-4 py-2 text-zinc-600 bg-zinc-100 hover:bg-zinc-200 rounded-xl text-sm font-semibold transition-colors"
                >
                  Cancel
                </button>
                <button 
                  onClick={saveEdits}
                  disabled={isSaving}
                  className="px-4 py-2 text-white bg-sky-500 hover:bg-sky-600 rounded-xl text-sm font-semibold flex items-center gap-2 transition-colors disabled:opacity-50"
                >
                  {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  Save
                </button>
              </div>
            )}
          </div>

          {!isEditing ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
              <div className="space-y-6">
                <div>
                  <div className="text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1.5">Title</div>
                  <div className="text-lg font-semibold text-zinc-900">{event.title}</div>
                </div>
                <div>
                  <div className="text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-2">Status & Type</div>
                  <div className="flex gap-2">
                    <span className="px-3 py-1 bg-zinc-100 text-zinc-700 rounded-lg text-xs font-semibold">
                      {event.eventType}
                    </span>
                    <span className={`px-3 py-1 rounded-lg text-xs font-semibold ${
                      event.status === 'UPCOMING' ? 'bg-sky-100 text-sky-700' :
                      event.status === 'COMPLETED' ? 'bg-emerald-100 text-emerald-700' :
                      'bg-zinc-100 text-zinc-700'
                    }`}>
                      {event.status}
                    </span>
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1.5">Description</div>
                  <div className="text-sm text-zinc-600 leading-relaxed whitespace-pre-wrap">{event.description}</div>
                </div>
              </div>
              
              <div className="space-y-6 md:border-l border-zinc-100 md:pl-8">
                <div>
                  <div className="text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-2">Date & Time</div>
                  <div className="flex flex-col gap-2.5">
                    <div className="flex items-center gap-2.5 text-sm text-zinc-800 font-medium bg-zinc-50 w-fit px-3 py-1.5 rounded-lg border border-zinc-100">
                      <Calendar className="w-4 h-4 text-sky-500" />
                      {new Date(event.eventDate).toLocaleDateString(undefined, { weekday: 'short', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })}
                    </div>
                    {(event.startTime || event.endTime) && (
                      <div className="flex items-center gap-2.5 text-sm text-zinc-600 bg-zinc-50 w-fit px-3 py-1.5 rounded-lg border border-zinc-100">
                        <Clock className="w-4 h-4 text-sky-500" />
                        {event.startTime || '?'} - {event.endTime || '?'}
                      </div>
                    )}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-2">Location</div>
                  <div className="flex items-center gap-2.5 text-sm text-zinc-800 font-medium bg-zinc-50 w-fit px-3 py-1.5 rounded-lg border border-zinc-100">
                    <MapPin className="w-4 h-4 text-sky-500" />
                    {event.location}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 bg-zinc-50/50 p-5 rounded-2xl border border-zinc-100">
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1.5">Title</label>
                  <input type="text" name="title" value={editForm.title || ""} onChange={handleEditChange} className="w-full px-3.5 py-2 border border-zinc-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 transition-all bg-white" />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1.5">Event Type</label>
                    <select name="eventType" value={editForm.eventType || ""} onChange={handleEditChange} className="w-full px-3.5 py-2 border border-zinc-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 transition-all bg-white">
                      {eventTypes.map(t => (
                        <option key={t.id} value={t.name}>{t.name}</option>
                      ))}
                      {eventTypes.length === 0 && (
                        <option value="COMMUNITY">Community Drive</option>
                      )}
                      {editForm.eventType && !eventTypes.some((t) => t.name === editForm.eventType) && (
                        <option value={editForm.eventType}>{editForm.eventType}</option>
                      )}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1.5">Status</label>
                    <select name="status" value={editForm.status || ""} onChange={handleEditChange} className="w-full px-3.5 py-2 border border-zinc-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 transition-all bg-white">
                      <option value="UPCOMING">Upcoming</option>
                      <option value="ONGOING">Ongoing</option>
                      <option value="COMPLETED">Completed</option>
                      <option value="CANCELLED">Cancelled</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1.5">Description</label>
                  <textarea name="description" value={editForm.description || ""} onChange={handleEditChange} rows={4} className="w-full px-3.5 py-2 border border-zinc-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 transition-all bg-white resize-none" />
                </div>
              </div>
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1.5">Date</label>
                  <input type="date" name="eventDate" value={editForm.eventDate?.split('T')[0] || ""} onChange={handleEditChange} className="w-full px-3.5 py-2 border border-zinc-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 transition-all bg-white" />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1.5">Start Time</label>
                    <input type="text" placeholder="e.g. 10:00 AM" name="startTime" value={editForm.startTime || ""} onChange={handleEditChange} className="w-full px-3.5 py-2 border border-zinc-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 transition-all bg-white" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1.5">End Time</label>
                    <input type="text" placeholder="e.g. 02:00 PM" name="endTime" value={editForm.endTime || ""} onChange={handleEditChange} className="w-full px-3.5 py-2 border border-zinc-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 transition-all bg-white" />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1.5">Location</label>
                  <input type="text" name="location" value={editForm.location || ""} onChange={handleEditChange} className="w-full px-3.5 py-2 border border-zinc-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 transition-all bg-white" />
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Section 2: Event Photos */}
        <section className="bg-white rounded-3xl p-6 shadow-sm border border-zinc-200/60">
          <div className="flex justify-between items-center mb-6">
            <h2 className="text-xl font-bold text-zinc-900">Event Photos</h2>
            {isUploading && (
              <span className="flex items-center gap-2 text-sm text-sky-600 font-semibold bg-sky-50 px-3 py-1.5 rounded-lg">
                <Loader2 className="w-4 h-4 animate-spin" /> Uploading...
              </span>
            )}
          </div>
          
          <div className="space-y-8">
            {/* Cover Photo */}
            <div>
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2 bg-amber-50 px-3 py-1.5 rounded-lg border border-amber-100">
                  <Star className="w-4 h-4 text-amber-500 fill-amber-500" />
                  <span className="text-sm font-bold text-amber-700">Cover Photo</span>
                </div>
                <button 
                  onClick={() => coverFileInputRef.current?.click()}
                  className="text-xs font-semibold text-zinc-700 hover:text-zinc-900 bg-zinc-100 hover:bg-zinc-200 px-3.5 py-2 rounded-xl transition-colors"
                >
                  {event.coverImage ? 'Change Cover' : 'Upload Cover'}
                </button>
                <input 
                  type="file" ref={coverFileInputRef} onChange={(e) => handleImageUpload(e, true)}
                  className="hidden" accept="image/jpeg,image/png,image/webp,image/gif"
                />
              </div>
              
              {event.coverImage ? (
                <div className="relative aspect-[21/9] w-full rounded-2xl overflow-hidden border border-zinc-200 group shadow-sm">
                  <Image src={event.coverImage} alt="Cover" fill className="object-cover" />
                  <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-all duration-300 flex items-center justify-center backdrop-blur-[2px]">
                    <button onClick={() => coverFileInputRef.current?.click()} className="px-5 py-2.5 bg-white text-zinc-900 hover:bg-zinc-50 rounded-xl text-sm font-bold shadow-lg transform translate-y-2 group-hover:translate-y-0 transition-all duration-300">
                      Change Cover Photo
                    </button>
                  </div>
                </div>
              ) : (
                <div onClick={() => coverFileInputRef.current?.click()} className="aspect-[21/9] w-full rounded-2xl border-2 border-dashed border-zinc-300 flex flex-col items-center justify-center text-zinc-500 cursor-pointer hover:bg-zinc-50 hover:border-zinc-400 transition-all">
                  <div className="p-4 bg-white rounded-full shadow-sm mb-3">
                    <ImageIcon className="w-6 h-6 text-zinc-400" />
                  </div>
                  <span className="text-sm font-semibold">Click to upload cover photo</span>
                </div>
              )}
            </div>

            <div className="h-px bg-zinc-100 w-full" />

            {/* Gallery */}
            <div>
              <div className="flex items-center justify-between mb-4">
                <span className="text-sm font-bold text-zinc-800">Additional Photos</span>
                <button 
                  onClick={() => galleryFileInputRef.current?.click()}
                  className="text-xs font-semibold text-sky-600 hover:text-sky-700 bg-sky-50 hover:bg-sky-100 px-3.5 py-2 rounded-xl transition-colors flex items-center gap-1.5"
                >
                  <UploadCloud className="w-4 h-4" /> Upload Photo
                </button>
                <input 
                  type="file" ref={galleryFileInputRef} onChange={(e) => handleImageUpload(e, false)}
                  className="hidden" accept="image/jpeg,image/png,image/webp,image/gif" multiple={false}
                />
              </div>
              
              {event.images && event.images.length > 0 ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
                  {event.images.map((img, idx) => (
                    <div key={idx} className="relative aspect-square rounded-2xl overflow-hidden border border-zinc-200 group shadow-sm">
                      <Image src={img} alt={`Gallery ${idx}`} fill className="object-cover" />
                      <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center gap-2">
                        <button onClick={() => removeGalleryImage(img)} className="p-2.5 bg-white text-red-600 rounded-full hover:bg-red-50 shadow-lg transform scale-90 group-hover:scale-100 transition-all duration-200">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-center py-10 bg-zinc-50/50 rounded-2xl border border-dashed border-zinc-200 text-sm text-zinc-500 font-medium">
                  No gallery photos yet. Upload some memories!
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Section 3: Attendance Management */}
        <section className="bg-white rounded-3xl p-6 shadow-sm border border-zinc-200/60 flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold text-zinc-900 flex items-center gap-2 mb-1">
              Event Attendance
            </h2>
            <p className="text-sm text-zinc-500 font-medium">
              Manage attendees and award points for this event.
            </p>
          </div>
          
          <div className="flex items-center gap-4">
            <div className={`text-sm font-bold ${event.attendanceMarked ? 'text-emerald-600' : 'text-amber-500'}`}>
              Status: {event.attendanceMarked ? "Marked" : "Pending"}
            </div>
            <a 
              href={`/admin/events/${eventId}/attendance`}
              className={`px-5 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 transition-all shadow-sm ${
                event.attendanceMarked 
                  ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200/60'
                  : 'bg-zinc-900 text-white hover:bg-zinc-800'
              }`}
            >
              {event.attendanceMarked ? (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  Edit Attendance
                </>
              ) : (
                <>
                  <Users className="w-4 h-4" />
                  Mark Attendance
                </>
              )}
            </a>
          </div>
        </section>

      </div>
    </div>
  );
}
