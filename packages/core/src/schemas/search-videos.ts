import * as z from 'zod/mini';
import { object } from './object';
import { ContentLibraryVideoSchema, VideoPageFields } from './video-resource';
import { SearchTextQuerySchema } from './search';

export const SearchVideosQuerySchema = SearchTextQuerySchema;

export const SearchVideosOptionsSchema = object(VideoPageFields);

export type SearchVideosOptions = z.infer<typeof SearchVideosOptionsSchema>;

export const SearchVideosWireSchema = object({
  videos: z.array(ContentLibraryVideoSchema),
  user_intent: z.optional(z.nullable(z.string())),
  did_you_mean: z.array(z.string()),
  search_instead_for: z.optional(z.nullable(z.string())),
  next_page_token: z.optional(z.nullable(z.string())),
});

export type SearchVideosWire = z.infer<typeof SearchVideosWireSchema>;

export const SearchVideosResponseSchema = object({
  videos: z.array(ContentLibraryVideoSchema),
  userIntent: z.optional(z.string()),
  didYouMean: z.array(z.string()),
  searchInsteadFor: z.nullable(z.string()),
  nextPageToken: z.nullable(z.string()),
});

export type SearchVideosResponse = Readonly<z.infer<typeof SearchVideosResponseSchema>>;
