/**
 * `@zocdoc/api-components/mcp` — for rendering these components inside a Zocdoc MCP Apps widget.
 *
 * In a widget, the MCP server is the only path to Zocdoc's APIs and the only holder of credentials;
 * the host blocks any origin the server doesn't allow. So the components run in supplied mode: tool
 * results become their properties through these mappers, and their events become `tools/call`
 * requests through the host bridge (`tool-calls.ts`). Nothing here calls `fetch` or
 * `configureZocdoc`, and nothing here imports a component except for its types, so this entry adds
 * no custom-element registrations to a bundle.
 *
 * The bridge itself (the `postMessage` JSON-RPC to the host) is the widget's own and is not part of
 * this package.
 */
export {
  fromAvailabilityResult,
  fromFindCareResult,
  fromSearchProviders,
  toAvailability,
  toProviderLocation,
  toProviderLocationFromAvailability,
  type ProviderResultsData,
} from './map.js';
export {
  BOOK_APPOINTMENT_TOOL,
  bookingModelContext,
  bookingState,
  confirmBookingArgs,
  prepareBookingArgs,
  type BookingState,
  type BookingView,
  type PrepareBookingInput,
} from './booking.js';
export {
  MCP_TOOLS,
  availabilityRequestToolCall,
  findCareSource,
  pageChangeToolCall,
  slotSelectToolCall,
  windowChangeToolCall,
  type McpResultsContext,
  type McpResultsSource,
  type McpToolCall,
  type McpToolName,
} from './tool-calls.js';
export {
  MCP_BOOKING_OUTCOMES,
  MCP_FIND_CARE_STATUSES,
  type McpAvailabilityResult,
  type McpBookingBlocked,
  type McpBookingIssue,
  type McpBookingOutcome,
  type McpBookingResult,
  type McpBookingSummary,
  type McpFindCareResult,
  type McpFindCareStatus,
  type McpLocation,
  type McpProvider,
  type McpProviderAvailability,
  type McpProviderLocation,
  type McpSearchProvidersResult,
  type McpTimeslot,
} from './types.js';
