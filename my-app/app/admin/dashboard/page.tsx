"use client";

import { todayInIndia } from "@/lib/event-status";
import { getEventPhotos } from "@/lib/event-images";
import { useState, useEffect, useCallback, useRef } from "react";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import Image from "@/app/components/SafeImage";
import Link from "next/link";
import toast from "react-hot-toast";
import {
  validateImageFile,
  compressImageIfNeeded,
  parseUploadResponseError,
  MAX_IMAGE_SIZE_MB,
  MAX_IMAGE_SIZE_BYTES,
} from "@/lib/image-client";
import {
  BarChart3,
  Calendar,
  Clock,
  MapPin,
  Users,
  Plus,
  Edit2,
  Trash2,
  Search,
  UploadCloud,
  Check,
  X,
  AlertCircle,
  CheckCircle2,
  Loader2,
  Layers,
  ExternalLink,
  Lock,
  Sparkles,
  RefreshCw,
  Star,
  Award,
  List,
  Gift
} from "lucide-react";

interface EventType {
  id: string;
  name: string;
  points: number;
}

interface ParticipantUser {
  id: string;
  username: string;
  email: string;
  role?: string;
  status?: string;
}

interface EventItem {
  id: string;
  title: string;
  description: string;
  eventType: string;
  coverImage?: string | null;
  images: string[];
  participantIds: string[];
  requestedParticipantIds?: string[];
  participants?: ParticipantUser[];
  eventDate: string;
  location: string;
  startTime?: string | null;
  endTime?: string | null;
  status: string;
  attendanceMarked?: boolean;
  createdAt?: string;
  isFromDatabase?: boolean;
}



const EVENT_STATUSES = ["ALL", "UPCOMING", "ONGOING", "COMPLETED", "CANCELLED"];

export default function AdminDashboardPage() {
  const { data: session, status: authStatus } = useSession();
  const router = useRouter();

  // Data states
  const [events, setEvents] = useState<EventItem[]>([]);
  const [users, setUsers] = useState<ParticipantUser[]>([]);
  const [eventTypes, setEventTypes] = useState<EventType[]>([]);
  const [loading, setLoading] = useState(true);
  const [isDbConnected, setIsDbConnected] = useState<boolean | null>(null);

  const [activeDashboardTab, setActiveDashboardTab] = useState<"EVENTS" | "EVENT_TYPES" | "GIVE_POINTS">("EVENTS");

  // Filter & Search states
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedType, setSelectedType] = useState("ALL");
  const [selectedStatus, setSelectedStatus] = useState("ALL");

  // Modal states
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [activeModalTab, setActiveModalTab] = useState<"DETAILS" | "MEDIA">("DETAILS");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  // Form Fields
  const [formTitle, setFormTitle] = useState("");
  const [formDescription, setFormDescription] = useState("");
  const [formEventType, setFormEventType] = useState("COMMUNITY");
  const [formStatus, setFormStatus] = useState("UPCOMING");
  const [formDate, setFormDate] = useState("");
  const [formStartTime, setFormStartTime] = useState("");
  const [formEndTime, setFormEndTime] = useState("");
  const [formLocation, setFormLocation] = useState("");
  const [formImages, setFormImages] = useState<string[]>([]);
  const [formCoverImage, setFormCoverImage] = useState<string | null>(null);

  // Image Upload states
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [isUploadingCoverImage, setIsUploadingCoverImage] = useState(false);
  const [imageUploadError, setImageUploadError] = useState<string | null>(null);
  const [manualImageUrl, setManualImageUrl] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Deletion state
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Give Points State
  const [selectedUsers, setSelectedUsers] = useState<Set<string>>(new Set());
  const [pointsAmount, setPointsAmount] = useState<number | "">("");
  const [pointsReason, setPointsReason] = useState("");
  const [isGivingPoints, setIsGivingPoints] = useState(false);
  const [givePointsSuccess, setGivePointsSuccess] = useState<string | null>(null);

  const handleGivePoints = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedUsers.size === 0 || !pointsAmount || !pointsReason) return;
    setIsGivingPoints(true);
    try {
      const res = await fetch("/api/admin/give-points", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userIds: Array.from(selectedUsers),
          amount: Number(pointsAmount),
          reason: pointsReason
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Failed to give points");
      setGivePointsSuccess(json.message || `Successfully gave ${pointsAmount} points.`);
      setSelectedUsers(new Set());
      setPointsAmount("");
      setPointsReason("");
      setTimeout(() => setGivePointsSuccess(null), 3000);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error giving points.");
    } finally {
      setIsGivingPoints(false);
    }
  };

  // Event Types State
  const [newTypeName, setNewTypeName] = useState("");
  const [newTypePoints, setNewTypePoints] = useState<number | "">("");
  const [editingTypeId, setEditingTypeId] = useState<string | null>(null);
  const [editTypePoints, setEditTypePoints] = useState<number | "">("");

  const loadEventTypes = async () => {
    const res = await fetch("/api/admin/event-types");
    const data = await res.json();
    if (res.ok) {
      setEventTypes(Array.isArray(data) ? data : data.eventTypes || []);
    }
  };

  const handleAddEventType = async (e: React.FormEvent) => {
    e.preventDefault();
    // 0 is a valid number of points.
    if (!newTypeName.trim() || newTypePoints === "") return;
    try {
      const res = await fetch("/api/admin/event-types", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newTypeName, points: Number(newTypePoints) })
      });
      if (res.ok) {
        setNewTypeName("");
        setNewTypePoints("");
        loadEventTypes();
      } else {
        const json = await res.json().catch(() => ({}));
        toast.error(json.error || "Could not add event type");
      }
    } catch (err) {
      toast.error("Error adding event type");
    }
  };

  const handleUpdateEventType = async (id: string) => {
    if (editTypePoints === "") return;
    try {
      const res = await fetch(`/api/admin/event-types/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ points: Number(editTypePoints) })
      });
      if (res.ok) {
        setEditingTypeId(null);
        loadEventTypes();
      } else {
        const json = await res.json().catch(() => ({}));
        toast.error(json.error || "Could not update event type");
      }
    } catch (err) {
      toast.error("Error updating event type");
    }
  };

  const handleDeleteEventType = async (id: string) => {
    if (!confirm("Are you sure?")) return;
    try {
      const res = await fetch(`/api/admin/event-types/${id}`, { method: "DELETE" });
      if (res.ok) {
        loadEventTypes();
      } else {
        const json = await res.json().catch(() => ({}));
        toast.error(json.error || "Could not delete event type");
      }
    } catch (err) {
      toast.error("Error deleting event type");
    }
  };

  // Auth guard
  useEffect(() => {
    if (authStatus === "loading") return;
    if (!session) {
      router.push("/login?callbackUrl=/admin/dashboard");
      return;
    }
    if (session.user?.role !== "ADMIN") {
      router.push("/");
      return;
    }
  }, [authStatus, session, router]);

  // Fetch Events
  const fetchEvents = useCallback(async () => {
    try {
      const res = await fetch("/api/events");
      const data = await res.json();
      if (res.ok && data.events) {
        setEvents(data.events);
        if (typeof data.databaseConnected === "boolean") {
          setIsDbConnected(data.databaseConnected);
        }
      }
    } catch (err) {
      console.error("Failed to load events", err);
    }
  }, []);

  useEffect(() => {
    let ignore = false;

    async function loadData() {
      try {
        const [eventsRes, usersRes, eventTypesRes] = await Promise.all([
          fetch("/api/events"),
          fetch("/api/admin/users"),
          fetch("/api/admin/event-types"),
        ]);

        const eventsData = await eventsRes.json();
        const usersData = await usersRes.json();
        const eventTypesData = await eventTypesRes.json();

        if (!ignore) {
          if (eventsRes.ok && eventsData.events) {
            setEvents(eventsData.events);
            if (typeof eventsData.databaseConnected === "boolean") {
              setIsDbConnected(eventsData.databaseConnected);
            }
          }
          if (usersRes.ok && usersData.users) {
            setUsers(usersData.users);
          }
          if (eventTypesRes.ok) {
            setEventTypes(Array.isArray(eventTypesData) ? eventTypesData : eventTypesData.eventTypes || []);
          }
        }
      } catch (err) {
        console.error("Error loading dashboard data:", err);
      } finally {
        if (!ignore) setLoading(false);
      }
    }

    if (session?.user?.role === "ADMIN") {
      loadData();
    }
    return () => {
      ignore = true;
    };
  }, [session]);

  // Open Create Modal
  const handleOpenCreateModal = () => {
    setEditingEventId(null);
    setActiveModalTab("DETAILS");
    setFormTitle("");
    setFormDescription("");
    setFormEventType(eventTypes.length > 0 ? eventTypes[0].name : "COMMUNITY");
    setFormStatus("UPCOMING");
    setFormDate(todayInIndia());
    setFormStartTime("");
    setFormEndTime("");
    setFormLocation("");
    setFormImages([]);
    setFormCoverImage(null);
    setFormError(null);
    setFormSuccess(null);
    setImageUploadError(null);
    setIsModalOpen(true);
  };

  // Open Edit Modal
  const handleOpenEditModal = (event: EventItem) => {
    setEditingEventId(event.id);
    setActiveModalTab("DETAILS");
    setFormTitle(event.title);
    setFormDescription(event.description);
    setFormEventType(event.eventType || (eventTypes.length > 0 ? eventTypes[0].name : "COMMUNITY"));
    setFormStatus(event.status || "UPCOMING");

    // Format date string to YYYY-MM-DD for date input
    const d = new Date(event.eventDate);
    const dateStr = !isNaN(d.getTime()) ? d.toISOString().split("T")[0] : "";
    setFormDate(dateStr);

    setFormStartTime(event.startTime || "");
    setFormEndTime(event.endTime || "");
    setFormLocation(event.location);
    setFormImages(event.images || []);
    setFormCoverImage(event.coverImage || null);
    setFormError(null);
    setFormSuccess(null);
    setImageUploadError(null);
    setIsModalOpen(true);
  };

  // Handle Image Upload via API
  const handleImageFileChange = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setIsUploadingImage(true);
    setImageUploadError(null);

    const errors: string[] = [];
    let successCount = 0;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];

      // 1. Initial format and sanity validation
      const initialValidation = validateImageFile(file, 25);
      if (!initialValidation.valid) {
        errors.push(initialValidation.error || `${file.name}: Invalid file format`);
        continue;
      }

      try {
        // 2. Client-side compression for high-res photos
        const fileToUpload = await compressImageIfNeeded(file);

        // 3. Strict size limit check after compression
        if (fileToUpload.size > MAX_IMAGE_SIZE_BYTES) {
          const sizeMb = (fileToUpload.size / (1024 * 1024)).toFixed(1);
          errors.push(
            `"${file.name}" is too large (${sizeMb}MB). Maximum allowed size is ${MAX_IMAGE_SIZE_MB}MB.`
          );
          continue;
        }

        const formData = new FormData();
        formData.append("file", fileToUpload);
        formData.append("title", formTitle || file.name);
        formData.append("category", "EVENTS");

        const res = await fetch("/api/admin/images", {
          method: "POST",
          body: formData,
        });

        if (!res.ok) {
          const parsedError = await parseUploadResponseError(res, file.name);
          throw new Error(parsedError);
        }

        const data = await res.json();
        if (data.warning) toast(data.warning, { icon: "⚠️", duration: 8000 });
        if (data.image?.url) {
          setFormImages((prev) => [...prev, data.image.url]);
          successCount++;
        }
      } catch (err: unknown) {
        const errorMsg =
          err instanceof Error ? err.message : `Failed to upload ${file.name}`;
        console.warn(`Upload error for ${file.name}:`, errorMsg);
        errors.push(errorMsg);
      }
    }

    if (errors.length > 0) {
      const combinedError = errors.join("\n");
      setImageUploadError(combinedError);
      toast.error(
        errors.length === 1
          ? errors[0]
          : `${errors.length} image(s) failed to upload. Check Photos tab.`
      );
    }

    if (successCount > 0) {
      toast.success(
        successCount === 1
          ? "Photo added to event gallery"
          : `${successCount} photos added to event gallery`
      );
    }

    setIsUploadingImage(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  // Add Image via manual URL with validation
  const handleAddManualImage = () => {
    const trimmed = manualImageUrl.trim();
    if (!trimmed) return;
    try {
      const parsed = new URL(trimmed);
      if (!["http:", "https:"].includes(parsed.protocol)) {
        setImageUploadError("Please enter a valid HTTP or HTTPS image URL.");
        return;
      }
      setFormImages((prev) => [...prev, trimmed]);
      setManualImageUrl("");
      setImageUploadError(null);
    } catch {
      setImageUploadError("Please enter a valid URL (e.g. https://example.com/photo.jpg).");
    }
  };

  // Set Cover Image (Moves selected image to index 0)
  const handleSetCoverImage = (indexToCover: number) => {
    if (indexToCover === 0) return;
    setFormImages((prev) => {
      const next = [...prev];
      const [selected] = next.splice(indexToCover, 1);
      return [selected, ...next];
    });
  };

  // Remove Image
  const handleRemoveImage = (indexToRemove: number) => {
    setFormImages((prev) => prev.filter((_, idx) => idx !== indexToRemove));
  };

  // Cover image upload handler
  const handleCoverImageUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];

    const validation = validateImageFile(file, 25);
    if (!validation.valid) {
      const errMsg =
        validation.error || `Cover photo must be a valid image under ${MAX_IMAGE_SIZE_MB}MB.`;
      setImageUploadError(errMsg);
      toast.error(errMsg);
      return;
    }

    setIsUploadingCoverImage(true);
    setImageUploadError(null);
    try {
      const fileToUpload = await compressImageIfNeeded(file);
      if (fileToUpload.size > MAX_IMAGE_SIZE_BYTES) {
        const sizeMb = (fileToUpload.size / (1024 * 1024)).toFixed(1);
        const errMsg = `Cover photo is too large (${sizeMb}MB). Maximum allowed size is ${MAX_IMAGE_SIZE_MB}MB.`;
        setImageUploadError(errMsg);
        toast.error(errMsg);
        return;
      }

      const formData = new FormData();
      formData.append("file", fileToUpload);
      formData.append("title", formTitle ? `${formTitle} Cover` : file.name);
      formData.append("category", "EVENTS");

      const res = await fetch("/api/admin/images", { method: "POST", body: formData });
      if (!res.ok) {
        const parsedError = await parseUploadResponseError(res, "Cover photo");
        throw new Error(parsedError);
      }

      const data = await res.json();
      if (data.warning) toast(data.warning, { icon: "⚠️", duration: 8000 });
      if (data.image?.url) {
        setFormCoverImage(data.image.url);
        toast.success("Cover photo uploaded successfully!");
      }
    } catch (err: unknown) {
      const errorMsg =
        err instanceof Error ? err.message : "Cover photo upload failed";
      setImageUploadError(errorMsg);
      toast.error(errorMsg);
    } finally {
      setIsUploadingCoverImage(false);
      if (coverInputRef.current) {
        coverInputRef.current.value = "";
      }
    }
  };

  const coverInputRef = useRef<HTMLInputElement>(null);

  // Submit Event Form (Create or Edit)
  const handleSubmitEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    if (!formTitle.trim()) {
      setFormError("Event title is required.");
      setActiveModalTab("DETAILS");
      return;
    }
    if (!formDescription.trim()) {
      setFormError("Event description is required.");
      setActiveModalTab("DETAILS");
      return;
    }
    if (!formDate) {
      setFormError("Event date is required.");
      setActiveModalTab("DETAILS");
      return;
    }
    if (!formLocation.trim()) {
      setFormError("Event location is required.");
      setActiveModalTab("DETAILS");
      return;
    }

    setIsSubmitting(true);

    try {
      const payload = {
        title: formTitle.trim(),
        description: formDescription.trim(),
        eventType: formEventType,
        status: formStatus,
        eventDate: new Date(formDate).toISOString(),
        startTime: formStartTime.trim() || null,
        endTime: formEndTime.trim() || null,
        location: formLocation.trim(),
        images: formImages,
        coverImage: formCoverImage,
      };

      const url = editingEventId ? `/api/events/${editingEventId}` : "/api/events";
      const method = editingEventId ? "PUT" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        let errorMsg = "Failed to save event.";
        if (res.status === 413) {
          errorMsg =
            "Event submission failed: Content is too large. Please remove large images or reduce the number of photos.";
        } else {
          try {
            const data = await res.json();
            errorMsg = data.error || data.message || errorMsg;
          } catch {
            const text = await res.text().catch(() => "");
            if (
              text &&
              text.length < 150 &&
              !text.includes("<html") &&
              !text.includes("<!DOCTYPE")
            ) {
              errorMsg = text.trim();
            }
          }
        }
        throw new Error(errorMsg);
      }

      const data = await res.json();

      setFormSuccess(editingEventId ? "Event updated successfully!" : "Event created successfully!");
      toast.success(editingEventId ? "Event updated!" : "Event created!");
      fetchEvents();

      setTimeout(() => {
        setIsModalOpen(false);
      }, 1000);
    } catch (err: unknown) {
      const errorMsg =
        err instanceof Error ? err.message : "Failed to save event.";
      setFormError(errorMsg);
      toast.error(errorMsg);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Delete Event
  const handleDeleteEvent = async (id: string, title: string) => {
    if (!confirm(`Delete event "${title}"? Attendance points it gave members will be removed. This cannot be undone.`)) return;

    setDeletingId(id);
    try {
      const res = await fetch(`/api/events/${id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to delete event.");
      }
      setEvents((prev) => prev.filter((e) => e.id !== id));
      toast.success("Event deleted successfully");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to delete event.");
    } finally {
      setDeletingId(null);
    }
  };

  // Filtered Events
  const filteredEvents = events.filter((e) => {
    // Events store the type in capitals; the filter lists type names as written.
    const matchesType = selectedType === "ALL" || e.eventType.toUpperCase() === selectedType.toUpperCase();
    const matchesStatus =
      selectedStatus === "ALL" || e.status.toUpperCase() === selectedStatus;
    const matchesSearch =
      e.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      e.description.toLowerCase().includes(searchQuery.toLowerCase()) ||
      e.location.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesType && matchesStatus && matchesSearch;
  });

  // Only approved members can receive points, so only they are offered.
  const approvedUsers = users.filter((u) => u.status === "APPROVED");

  // Metrics
  const totalEvents = events.length;
  const upcomingEvents = events.filter((e) => e.status.toUpperCase() === "UPCOMING").length;
  const completedEvents = events.filter((e) => e.status.toUpperCase() === "COMPLETED").length;
  const uniqueParticipantsCount = new Set(events.flatMap((e) => e.participantIds || [])).size;

  // Auth Loading Screen
  if (authStatus === "loading") {
    return (
      <div className="flex min-h-[60vh] items-center justify-center bg-white">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="h-8 w-8 animate-spin text-sky-500" />
          <p className="text-sm font-medium text-zinc-500">Checking administrator authorization...</p>
        </div>
      </div>
    );
  }

  // Access Denied Screen
  const isUnauthorized = !session || session.user?.role !== "ADMIN";
  if (isUnauthorized) {
    return (
      <div className="flex min-h-[70vh] items-center justify-center bg-slate-50/50 px-4">
        <div className="w-full max-w-md rounded-3xl border border-zinc-200 bg-white p-8 text-center shadow-lg">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-red-50 text-red-600 border border-red-100">
            <Lock className="h-7 w-7" />
          </div>
          <h2 className="text-xl font-bold text-zinc-900">Admin Access Required</h2>
          <p className="mt-2 text-sm text-zinc-500">
            You must be logged in as an Administrator to access the IMAGES Admin Dashboard.
          </p>
          <div className="mt-6 flex flex-col gap-2">
            <Link
              href="/login?callbackUrl=/admin/dashboard"
              className="w-full rounded-xl bg-black py-2.5 text-sm font-semibold text-white transition hover:bg-zinc-800 shadow-sm"
            >
              Sign in as Admin
            </Link>
            <Link
              href="/"
              className="w-full rounded-xl border border-zinc-200 py-2.5 text-sm font-medium text-zinc-600 transition hover:bg-zinc-50"
            >
              Back to Home
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-zinc-900 pb-24">
      {/* Main Container - Padded top so content sits comfortably below floating Navbar */}
      <main className="mx-auto max-w-7xl px-4 pt-16 sm:pt-20 sm:px-8">
        {/* Title & Action Section */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
          <div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-zinc-900">
              Admin management console
            </h1>
          </div>

          <div className="flex items-center gap-2.5 self-start sm:self-auto">
            <Link
              href="/admin/members"
              className="flex items-center justify-center gap-2 rounded-xl border border-zinc-300 bg-white px-4 py-2.5 text-xs sm:text-sm font-semibold text-zinc-700 shadow-sm hover:bg-zinc-50 transition"
            >
              <Users className="h-4 w-4" />
              <span>Members</span>
            </Link>
            <Link
              href="/admin/analytics"
              className="flex items-center justify-center gap-2 rounded-xl border border-zinc-300 bg-white px-4 py-2.5 text-xs sm:text-sm font-semibold text-zinc-700 shadow-sm hover:bg-zinc-50 transition"
            >
              <BarChart3 className="h-4 w-4" />
              <span>Analytics</span>
            </Link>
            <button
              onClick={handleOpenCreateModal}
              className="flex items-center justify-center gap-2 rounded-xl bg-black px-4 py-2.5 text-xs sm:text-sm font-semibold text-white shadow-md hover:bg-zinc-800 transition active:scale-[0.99]"
            >
              <Plus className="h-4 w-4 stroke-[2.5]" />
              <span>Create New Event</span>
            </button>
          </div>
        </div>

        {/* Tab Switcher */}
        <div className="flex flex-wrap items-center gap-2 mb-8 p-1 bg-zinc-200/50 rounded-2xl w-fit">
          <button
            onClick={() => setActiveDashboardTab("EVENTS")}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition ${
              activeDashboardTab === "EVENTS" ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-500 hover:text-zinc-700 hover:bg-zinc-200/50"
            }`}
          >
            <Calendar className="h-4 w-4" /> Events
          </button>
          <button
            onClick={() => setActiveDashboardTab("EVENT_TYPES")}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition ${
              activeDashboardTab === "EVENT_TYPES" ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-500 hover:text-zinc-700 hover:bg-zinc-200/50"
            }`}
          >
            <List className="h-4 w-4" /> Event Types
          </button>
          <button
            onClick={() => setActiveDashboardTab("GIVE_POINTS")}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition ${
              activeDashboardTab === "GIVE_POINTS" ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-500 hover:text-zinc-700 hover:bg-zinc-200/50"
            }`}
          >
            <Gift className="h-4 w-4" /> Give Points
          </button>
        </div>

        {activeDashboardTab === "EVENTS" && (
          <>
        {/* Pending Approvals Section */}
        {users.filter((u) => u.status === "PENDING").length > 0 && (
          <div className="mb-8 rounded-2xl border border-amber-200 bg-amber-50 p-5 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
              <div>
                <h2 className="text-lg font-bold text-amber-900 flex items-center gap-2">
                  <AlertCircle className="h-5 w-5 text-amber-600" />
                  Pending Approvals
                </h2>
                <p className="text-sm text-amber-700 mt-1">
                  The following users have requested to join. Approve them to grant access.
                </p>
              </div>
            </div>
            <div className="grid gap-3">
              {users
                .filter((u) => u.status === "PENDING")
                .map((pendingUser) => (
                  <div key={pendingUser.id} className="flex items-center justify-between rounded-xl bg-white p-4 border border-amber-100 shadow-sm">
                    <div>
                      <p className="font-semibold text-zinc-900">{pendingUser.username}</p>
                      <p className="text-xs text-zinc-500">{pendingUser.email} &middot; {pendingUser.role}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Link
                        href={`/profile/${pendingUser.id}`}
                        className="rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-semibold text-zinc-600 hover:bg-zinc-50"
                      >
                        View profile
                      </Link>
                      <button
                        onClick={async () => {
                          try {
                            const res = await fetch("/api/admin/approve-user", {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ userId: pendingUser.id }),
                            });
                            if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Approval failed");
                            setUsers((list) => list.map(u => u.id === pendingUser.id ? { ...u, status: "APPROVED" } : u));
                            toast.success("User approved");
                          } catch (err) {
                            toast.error(err instanceof Error ? err.message : "Approval failed");
                          }
                        }}
                        className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition shadow-xs"
                      >
                        Approve
                      </button>
                      <button
                        onClick={async () => {
                          if (!confirm(`Are you sure you want to reject the request for ${pendingUser.username}?`)) return;
                          try {
                            const res = await fetch("/api/admin/reject-user", {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ userId: pendingUser.id }),
                            });
                            if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Rejection failed");
                            setUsers((list) => list.map(u => u.id === pendingUser.id ? { ...u, status: "REJECTED" } : u));
                            toast.success("User request rejected");
                          } catch (err) {
                            toast.error(err instanceof Error ? err.message : "Rejection failed");
                          }
                        }}
                        className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 transition shadow-xs"
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                ))}
            </div>
          </div>
        )}



        {/* Filter & Search Bar */}
        <div className="rounded-2xl border border-zinc-200/90 bg-white p-4 shadow-xs mb-8">
          <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
            {/* Search */}
            <div className="relative flex-1">
              <Search className="absolute left-3.5 top-3 h-4 w-4 text-zinc-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search events by title, description, or location..."
                className="w-full rounded-xl border border-zinc-200 pl-10 pr-4 py-2.5 text-xs sm:text-sm outline-none transition focus:border-black focus:ring-1 focus:ring-black bg-zinc-50/50"
              />
            </div>

            {/* Filters */}
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedType}
                onChange={(e) => setSelectedType(e.target.value)}
                className="rounded-xl border border-zinc-200 bg-zinc-50/70 px-3 py-2 text-xs font-semibold outline-none text-zinc-700 hover:bg-zinc-100 transition"
              >
                {["ALL", ...eventTypes.map(t => t.name)].map((t) => (
                  <option key={t} value={t}>
                    Type: {t}
                  </option>
                ))}
              </select>

              <button
                onClick={fetchEvents}
                title="Refresh events"
                className="p-2.5 rounded-xl border border-zinc-200 text-zinc-600 hover:text-black hover:bg-zinc-50 transition"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin text-sky-600" : ""}`} />
              </button>
            </div>
          </div>
        </div>

        {/* Events Grid */}
        <div>
          {loading && events.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-zinc-400">
              <Loader2 className="h-8 w-8 animate-spin mb-3 text-sky-500" />
              <p className="text-sm font-medium">Loading events catalog...</p>
            </div>
          ) : filteredEvents.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-zinc-300 py-20 text-center bg-white shadow-xs">
              <Calendar className="h-12 w-12 text-zinc-300 mb-2" />
              <p className="text-base font-bold text-zinc-800">
                No events match your criteria
              </p>
              <p className="text-xs text-zinc-500 max-w-sm mt-1">
                Try modifying your search or click &ldquo;Create New Event&rdquo; to publish your first initiative.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredEvents.map((evt) => {
                const photos = getEventPhotos(evt);
                return (
                <div
                  key={evt.id}
                  className="group flex flex-col rounded-3xl border border-zinc-200/90 bg-white overflow-hidden shadow-xs hover:shadow-lg transition-all duration-300 hover:-translate-y-0.5"
                >
                  {/* Event Banner */}
                  <div className="relative aspect-[16/10] w-full bg-zinc-100 overflow-hidden">
                    {photos.length > 0 ? (
                      <Image
                        src={photos[0]}
                        alt={evt.title}
                        fill
                        sizes="(max-width: 768px) 100vw, 400px"
                        className="object-cover group-hover:scale-105 transition-transform duration-500"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-zinc-400">
                        <Layers className="h-8 w-8" />
                      </div>
                    )}

                    {/* Badges Overlay */}
                    <div className="absolute top-3 left-3 flex items-center gap-1.5">
                      <span className="rounded-full bg-black/70 backdrop-blur-md px-2.5 py-0.5 text-[10px] font-bold text-white uppercase tracking-wider">
                        {evt.eventType}
                      </span>
                    </div>

                    {photos.length > 1 && (
                      <span className="absolute bottom-3 right-3 rounded-full bg-black/70 backdrop-blur-md px-2.5 py-0.5 text-[10px] font-medium text-white">
                        📷 {photos.length} photos
                      </span>
                    )}
                  </div>

                  {/* Body Content */}
                  <div className="p-5 flex flex-col justify-between flex-1">
                    <div>
                      <h3
                        className="text-base font-bold text-zinc-900 line-clamp-1 group-hover:text-sky-600 transition-colors"
                        title={evt.title}
                      >
                        {evt.title}
                      </h3>

                      <p className="mt-2 text-xs text-zinc-500 line-clamp-2 leading-relaxed">
                        {evt.description}
                      </p>

                      <div className="mt-4 space-y-1.5 text-xs text-zinc-600">
                        <div className="flex items-center gap-2">
                          <Calendar className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
                          <span>
                            {new Date(evt.eventDate).toLocaleDateString("en-US", {
                              month: "short",
                              day: "numeric",
                              year: "numeric",
                              timeZone: "UTC",
                            })}
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <MapPin className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
                          <span className="truncate">{evt.location}</span>
                        </div>

                        {(evt.startTime || evt.endTime) && (
                          <div className="flex items-center gap-2">
                            <Clock className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
                            <span>
                              {evt.startTime || "TBD"} {evt.endTime ? `- ${evt.endTime}` : ""}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Footer with Manage Event link */}
                    <div className="mt-5 pt-4 border-t border-zinc-100 flex items-center justify-between">
                      <div className="flex items-center gap-1.5 text-xs">
                        <Users className="h-3.5 w-3.5 text-zinc-400" />
                        {evt.attendanceMarked ? (
                          <span className="font-semibold text-emerald-600">Attendance Marked</span>
                        ) : (
                          <span className="font-semibold text-amber-500">Attendance Pending</span>
                        )}
                      </div>

                      <Link
                        href={`/admin/events/${evt.id}`}
                        target="_blank"
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-sky-600 bg-sky-50 border border-sky-100 hover:bg-sky-100 transition"
                      >
                        <span>Manage Event</span>
                        <ExternalLink className="h-3 w-3" />
                      </Link>
                    </div>
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </div>
          </>
        )}

        {activeDashboardTab === "EVENT_TYPES" && (
          <div className="space-y-6">
            <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
              <h2 className="text-xl font-bold text-zinc-900 mb-6">Manage Event Types</h2>
              
              <form onSubmit={handleAddEventType} className="flex flex-col sm:flex-row gap-4 mb-8 bg-zinc-50 p-4 rounded-2xl border border-zinc-100">
                <div className="flex-1">
                  <label className="block text-xs font-bold text-zinc-700 mb-1">Name</label>
                  <input type="text" required value={newTypeName} onChange={(e) => setNewTypeName(e.target.value)} placeholder="e.g. BLOOD_DONATION" className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm outline-none focus:border-sky-500" />
                </div>
                <div className="w-full sm:w-32">
                  <label className="block text-xs font-bold text-zinc-700 mb-1">Points</label>
                  <input type="number" min={0} step={1} required value={newTypePoints} onChange={(e) => setNewTypePoints(e.target.value ? Number(e.target.value) : "")} placeholder="10" className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm outline-none focus:border-sky-500" />
                </div>
                <div className="flex items-end">
                  <button type="submit" className="w-full sm:w-auto flex items-center justify-center gap-2 rounded-xl bg-black px-4 py-2 text-sm font-semibold text-white shadow-md hover:bg-zinc-800 transition">
                    <Plus className="h-4 w-4" /> Add Type
                  </button>
                </div>
              </form>

              <div className="grid gap-3">
                {eventTypes.map(type => (
                  <div key={type.id} className="flex items-center justify-between p-4 rounded-xl border border-zinc-200 hover:border-zinc-300 transition-colors">
                    <div>
                      <div className="font-bold text-zinc-900">{type.name}</div>
                      {editingTypeId === type.id ? (
                        <div className="flex items-center gap-2 mt-2">
                          <input type="number" min={0} step={1} value={editTypePoints} onChange={(e) => setEditTypePoints(e.target.value ? Number(e.target.value) : "")} className="w-24 rounded-lg border border-zinc-200 px-2 py-1 text-sm outline-none focus:border-sky-500" />
                          <button onClick={() => handleUpdateEventType(type.id)} className="text-xs bg-sky-500 text-white px-3 py-1.5 rounded-lg font-semibold hover:bg-sky-600 transition">Save</button>
                          <button onClick={() => setEditingTypeId(null)} className="text-xs bg-zinc-200 text-zinc-700 px-3 py-1.5 rounded-lg font-semibold hover:bg-zinc-300 transition">Cancel</button>
                        </div>
                      ) : (
                        <div className="text-sm font-medium text-amber-600 flex items-center gap-1 mt-1">
                          <Award className="h-4 w-4" /> {type.points} points
                        </div>
                      )}
                    </div>
                    
                    {!editingTypeId && (
                      <div className="flex items-center gap-2">
                        <button onClick={() => { setEditingTypeId(type.id); setEditTypePoints(type.points); }} className="p-2 rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 transition" title="Edit points"><Edit2 className="h-4 w-4" /></button>
                        <button onClick={() => handleDeleteEventType(type.id)} className="p-2 rounded-lg text-red-400 hover:bg-red-50 hover:text-red-600 transition" title="Delete type"><Trash2 className="h-4 w-4" /></button>
                      </div>
                    )}
                  </div>
                ))}
                {eventTypes.length === 0 && (
                  <div className="text-center py-8 text-zinc-500 text-sm">No event types found. Add some above.</div>
                )}
              </div>
            </div>
          </div>
        )}

        {activeDashboardTab === "GIVE_POINTS" && (
          <div className="space-y-6">
            <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
              <h2 className="text-xl font-bold text-zinc-900 mb-6">Give Points to Users</h2>
              
              {givePointsSuccess && (
                <div className="mb-6 flex items-center gap-2 rounded-xl bg-emerald-50 border border-emerald-200 p-4 text-emerald-700 font-medium">
                  <CheckCircle2 className="h-5 w-5 text-emerald-500" />
                  {givePointsSuccess}
                </div>
              )}

              <form onSubmit={handleGivePoints} className="space-y-6">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-zinc-700 mb-1">Amount to Give</label>
                    <input type="number" required value={pointsAmount} onChange={(e) => setPointsAmount(e.target.value ? Number(e.target.value) : "")} placeholder="e.g. 50" className="w-full rounded-xl border border-zinc-200 px-3.5 py-2.5 text-sm outline-none focus:border-sky-500 transition" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-zinc-700 mb-1">Reason</label>
                    <input type="text" required value={pointsReason} onChange={(e) => setPointsReason(e.target.value)} placeholder="e.g. Excellent volunteering" className="w-full rounded-xl border border-zinc-200 px-3.5 py-2.5 text-sm outline-none focus:border-sky-500 transition" />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-3">
                    <label className="block text-xs font-bold text-zinc-700">Select Users ({selectedUsers.size} selected)</label>
                    <button type="button" onClick={() => {
                      if (selectedUsers.size === approvedUsers.length) setSelectedUsers(new Set());
                      else setSelectedUsers(new Set(approvedUsers.map(u => u.id)));
                    }} className="text-xs font-semibold text-sky-600 hover:text-sky-700 transition">
                      {selectedUsers.size === approvedUsers.length ? "Deselect All" : "Select All"}
                    </button>
                  </div>
                  
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 max-h-[400px] overflow-y-auto p-1">
                    {approvedUsers.map(user => (
                      <label key={user.id} className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${selectedUsers.has(user.id) ? "border-sky-500 bg-sky-50 shadow-sm" : "border-zinc-200 hover:border-zinc-300"}`}>
                        <input type="checkbox" className="mt-1 text-sky-500 focus:ring-sky-500 rounded" checked={selectedUsers.has(user.id)} onChange={(e) => {
                          const newSet = new Set(selectedUsers);
                          if (e.target.checked) newSet.add(user.id);
                          else newSet.delete(user.id);
                          setSelectedUsers(newSet);
                        }} />
                        <div>
                          <div className="font-bold text-zinc-900 text-sm">{user.username}</div>
                          <div className="text-xs text-zinc-500">{user.email}</div>
                        </div>
                      </label>
                    ))}
                    {approvedUsers.length === 0 && (
                      <div className="col-span-full text-center py-8 text-zinc-500 text-sm">No approved members yet.</div>
                    )}
                  </div>
                </div>

                <div className="pt-4 border-t border-zinc-100 flex justify-end">
                  <button type="submit" disabled={isGivingPoints || selectedUsers.size === 0 || !pointsAmount || !pointsReason} className="flex items-center gap-2 rounded-xl bg-black px-6 py-2.5 text-sm font-semibold text-white shadow-md hover:bg-zinc-800 transition disabled:opacity-50">
                    {isGivingPoints ? <Loader2 className="h-4 w-4 animate-spin" /> : <Gift className="h-4 w-4" />}
                    Award Points
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

      </main>

      {/* CREATE / EDIT EVENT MODAL */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs animate-fade-in">
          <div className="relative w-full max-w-2xl max-h-[88vh] flex flex-col rounded-3xl border border-zinc-200 bg-white shadow-2xl overflow-hidden">
            {/* Modal Header */}
            <div className="p-5 pb-3 border-b border-zinc-100 bg-slate-50/70 shrink-0">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-lg font-bold text-zinc-900">
                    {editingEventId ? "Edit Event" : "Create New Event"}
                  </h3>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    Configure event details and upload photos.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="p-1.5 rounded-xl text-zinc-400 hover:text-black hover:bg-zinc-200/60 transition"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {/* Segmented Step Tabs */}
              <div className="flex items-center gap-1.5 mt-3 p-1 rounded-xl bg-zinc-100 border border-zinc-200/60">
                <button
                  type="button"
                  onClick={() => setActiveModalTab("DETAILS")}
                  className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold transition ${
                    activeModalTab === "DETAILS"
                      ? "bg-white text-zinc-900 shadow-xs"
                      : "text-zinc-600 hover:text-zinc-900"
                  }`}
                >
                  1. Details & Venue
                </button>
                <button
                  type="button"
                  onClick={() => setActiveModalTab("MEDIA")}
                  className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold transition flex items-center justify-center gap-1.5 ${
                    activeModalTab === "MEDIA"
                      ? "bg-white text-zinc-900 shadow-xs"
                      : "text-zinc-600 hover:text-zinc-900"
                  }`}
                >
                  <span>2. Photos</span>
                  {formImages.length > 0 && (
                    <span className="rounded-full bg-sky-500 text-white text-[10px] px-1.5 py-0.2">
                      {formImages.length}
                    </span>
                  )}
                  {imageUploadError && (
                    <span
                      className="h-2 w-2 rounded-full bg-red-500 animate-pulse"
                      title="Upload error in Photos"
                    />
                  )}
                </button>
              </div>
            </div>

            {/* Form Body */}
            <form
              onSubmit={handleSubmitEvent}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") {
                  e.preventDefault();
                }
              }}
              className="flex flex-col flex-1 overflow-hidden"
            >
              <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
                {/* Feedback Alerts */}
                {formError && (
                  <div className="flex items-start gap-2.5 rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-700">
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-500" />
                    <span>{formError}</span>
                  </div>
                )}

                {formSuccess && (
                  <div className="flex items-start gap-2.5 rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-700">
                    <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-500" />
                    <span>{formSuccess}</span>
                  </div>
                )}

                {/* TAB 1: DETAILS & SCHEDULE */}
                {activeModalTab === "DETAILS" && (
                  <div className="space-y-3.5 animate-fade-in">
                    <div>
                      <label className="block text-xs font-bold text-zinc-700 mb-1">
                        Event Title *
                      </label>
                      <input
                        type="text"
                        required
                        value={formTitle}
                        onChange={(e) => setFormTitle(e.target.value)}
                        placeholder="e.g. Asra Orphanage Educational Workshop"
                        className="w-full rounded-xl border border-zinc-300 px-3.5 py-2 text-sm outline-none transition focus:border-black bg-white"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-bold text-zinc-700 mb-1">
                          Category / Type
                        </label>
                        <select
                          value={formEventType}
                          onChange={(e) => setFormEventType(e.target.value)}
                          className="w-full rounded-xl border border-zinc-300 px-3 py-2 text-xs outline-none transition focus:border-black bg-white"
                        >
                          {eventTypes.map(t => (
                            <option key={t.id} value={t.name}>{t.name}</option>
                          ))}
                          {eventTypes.length === 0 && (
                            <option value="COMMUNITY">Community Drive</option>
                          )}
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs font-bold text-zinc-700 mb-1">
                          Event Date *
                        </label>
                        <input
                          type="date"
                          required
                          value={formDate}
                          onChange={(e) => setFormDate(e.target.value)}
                          className="w-full rounded-xl border border-zinc-300 px-3 py-1.5 text-xs outline-none transition focus:border-black bg-white"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-zinc-700 mb-1">
                          Start Time (Optional)
                        </label>
                        <input
                          type="text"
                          value={formStartTime}
                          onChange={(e) => setFormStartTime(e.target.value)}
                          placeholder="e.g. 10:00 AM"
                          className="w-full rounded-xl border border-zinc-300 px-3 py-1.5 text-xs outline-none transition focus:border-black bg-white"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-zinc-700 mb-1">
                          End Time (Optional)
                        </label>
                        <input
                          type="text"
                          value={formEndTime}
                          onChange={(e) => setFormEndTime(e.target.value)}
                          placeholder="e.g. 02:00 PM"
                          className="w-full rounded-xl border border-zinc-300 px-3 py-1.5 text-xs outline-none transition focus:border-black bg-white"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-zinc-700 mb-1">
                        Venue / Location *
                      </label>
                      <input
                        type="text"
                        required
                        value={formLocation}
                        onChange={(e) => setFormLocation(e.target.value)}
                        placeholder="e.g. Institute for the Blind, Sector 26, Chandigarh"
                        className="w-full rounded-xl border border-zinc-300 px-3.5 py-2 text-xs outline-none transition focus:border-black bg-white"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-zinc-700 mb-1">
                        Description *
                      </label>
                      <textarea
                        rows={3}
                        required
                        value={formDescription}
                        onChange={(e) => setFormDescription(e.target.value)}
                        placeholder="Detailed summary of the initiative, goals, impact, and activities..."
                        className="w-full rounded-xl border border-zinc-300 px-3.5 py-2 text-xs outline-none transition focus:border-black resize-y bg-white"
                      />
                    </div>
                  </div>
                )}

                {/* TAB 2: PHOTOS / MEDIA */}
                {activeModalTab === "MEDIA" && (
                  <div className="space-y-5 animate-fade-in">
                    {imageUploadError && (
                      <div className="flex items-start justify-between gap-2.5 rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-700 shadow-xs">
                        <div className="flex items-start gap-2">
                          <AlertCircle className="h-4 w-4 shrink-0 text-red-500 mt-0.5" />
                          <div className="whitespace-pre-line leading-relaxed font-medium">{imageUploadError}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setImageUploadError(null)}
                          className="text-red-400 hover:text-red-700 transition p-0.5 rounded-md hover:bg-red-100/50"
                          title="Dismiss error"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    )}

                    {/* ── COVER PHOTO SECTION ── */}
                    <div className="rounded-2xl border border-amber-200 bg-amber-50/50 p-4">
                      <div className="flex items-center justify-between mb-3">
                        <div>
                          <span className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                            <Star className="h-3.5 w-3.5 fill-amber-500 text-amber-500" />
                            Cover Photo
                          </span>
                          <p className="text-[11px] text-amber-700 mt-0.5">
                            This is the main photo displayed on event cards. Optional.
                          </p>
                        </div>
                        {formCoverImage && (
                          <button
                            type="button"
                            onClick={() => setFormCoverImage(null)}
                            className="text-[10px] font-semibold text-red-600 hover:text-red-700 transition"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                      {formCoverImage ? (
                        <div className="relative aspect-[16/9] w-full rounded-xl overflow-hidden border-2 border-amber-300">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={formCoverImage} alt="Cover" className="h-full w-full object-cover" />
                          <div className="absolute top-2 left-2 flex items-center gap-1 rounded-full bg-amber-500 px-2 py-0.5 text-[10px] font-bold text-white shadow-sm">
                            <Star className="h-3 w-3 fill-current" />
                            <span>Cover</span>
                          </div>
                        </div>
                      ) : (
                        <div
                          onClick={() => !isUploadingCoverImage && coverInputRef.current?.click()}
                          className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-amber-300 hover:border-amber-400 p-6 text-center cursor-pointer bg-white/60 hover:bg-white transition group ${isUploadingCoverImage ? "opacity-50 pointer-events-none" : ""}`}
                        >
                          <input
                            ref={coverInputRef}
                            type="file"
                            accept="image/jpeg,image/png,image/webp,image/gif"
                            className="hidden"
                            onChange={(e) => handleCoverImageUpload(e.target.files)}
                          />
                          {isUploadingCoverImage ? (
                            <div className="rounded-full bg-amber-100 border border-amber-200 p-2.5 text-amber-600 mb-2">
                              <Loader2 className="h-5 w-5 animate-spin" />
                            </div>
                          ) : (
                            <div className="rounded-full bg-amber-100 border border-amber-200 p-2.5 text-amber-600 group-hover:scale-105 transition-transform mb-2">
                              <UploadCloud className="h-5 w-5" />
                            </div>
                          )}
                          <div className="text-xs font-bold text-amber-900">{isUploadingCoverImage ? "Uploading Cover..." : "Click to upload cover photo"}</div>
                          {!isUploadingCoverImage && <p className="text-[10px] text-amber-600 mt-0.5">JPG, PNG, WebP, GIF (up to 5MB, auto-compressed for web)</p>}
                        </div>
                      )}
                    </div>

                    {/* ── EVENT GALLERY SECTION ── */}
                    <div className="rounded-2xl border border-zinc-200 bg-white p-4">
                      <div className="flex items-center justify-between mb-3">
                        <div>
                          <span className="text-xs font-bold text-zinc-800">
                            Event Gallery
                          </span>
                          <p className="text-[11px] text-zinc-500 mt-0.5">
                            Upload additional photos from the event. Optional.
                          </p>
                        </div>
                        <span className="text-xs font-semibold text-zinc-500 bg-zinc-100 px-2 py-0.5 rounded-md">
                          {formImages.length} {formImages.length === 1 ? "photo" : "photos"}
                        </span>
                      </div>

                      {/* Upload Dropzone */}
                      <div
                        onClick={() => fileInputRef.current?.click()}
                        className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-zinc-300 hover:border-zinc-400 p-5 text-center cursor-pointer bg-slate-50/50 hover:bg-slate-50 transition group"
                      >
                        <input
                          ref={fileInputRef}
                          type="file"
                          multiple
                          accept="image/jpeg,image/png,image/webp,image/gif"
                          className="hidden"
                          onChange={(e) => handleImageFileChange(e.target.files)}
                        />
                        <div className="rounded-full bg-sky-50 border border-sky-100 p-2.5 text-sky-600 group-hover:scale-105 transition-transform mb-2">
                          {isUploadingImage ? (
                            <Loader2 className="h-5 w-5 animate-spin text-sky-600" />
                          ) : (
                            <UploadCloud className="h-5 w-5 text-sky-600" />
                          )}
                        </div>
                        <div className="text-xs font-bold text-zinc-800">
                          {isUploadingImage ? "Uploading..." : "Click to add event photos"}
                        </div>
                        <p className="text-[10px] text-zinc-500 mt-0.5">
                          Supports JPG, PNG, WebP, GIF (up to 5MB each, auto-compressed for web)
                        </p>
                      </div>


                      {/* Gallery Thumbnails */}
                      {formImages.length > 0 && (
                        <div className="mt-3">
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                            {formImages.map((imgUrl, index) => (
                              <div key={index} className="group relative rounded-xl overflow-hidden border border-zinc-200 hover:border-zinc-300">
                                <div className="aspect-[16/10] w-full relative bg-zinc-100">
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img src={imgUrl} alt={`Event image ${index + 1}`} className="h-full w-full object-cover" />
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveImage(index)}
                                    title="Remove photo"
                                    className="absolute top-1.5 right-1.5 p-1 rounded-full bg-black/75 text-white hover:bg-red-600 transition shadow-sm"
                                  >
                                    <X className="h-3 w-3" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* TAB 3: PARTICIPANTS — REMOVED. Use Manage Event page instead. */}
              </div>

              {/* Fixed Modal Footer */}
              <div className="p-4 border-t border-zinc-100 bg-slate-50/70 flex items-center justify-between shrink-0">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="rounded-xl border border-zinc-300 px-4 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-100 transition"
                >
                  Cancel
                </button>

                <div className="flex items-center gap-2">
                  {activeModalTab === "MEDIA" && (
                    <button
                      type="button"
                      onClick={() => setActiveModalTab("DETAILS")}
                      className="rounded-xl border border-zinc-300 px-3.5 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-100 transition"
                    >
                      &larr; Back
                    </button>
                  )}

                  {activeModalTab === "DETAILS" && (
                    <button
                      type="button"
                      onClick={() => setActiveModalTab("MEDIA")}
                      className="rounded-xl border border-zinc-300 px-3.5 py-2 text-xs font-semibold text-zinc-800 hover:bg-zinc-100 transition"
                    >
                      Next: Photos &rarr;
                    </button>
                  )}

                  <button
                    type="submit"
                    disabled={isSubmitting || isUploadingImage || isUploadingCoverImage}
                    className="flex items-center gap-2 rounded-xl bg-black px-5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-zinc-800 transition disabled:opacity-50"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Saving...</span>
                      </>
                    ) : (
                      <span>{editingEventId ? "Update Event" : "Publish Event"}</span>
                    )}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
