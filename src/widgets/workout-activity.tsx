/**
 * Live Activities are iOS-only (workout-activity.ios.tsx). Other platforms, and the web export of the
 * server manifest, get no factory: @expo/ui's SwiftUI views must not even be imported there.
 */
import type { LiveActivityFactory } from 'expo-widgets';

import type { WorkoutActivityProps } from '@/lib/live-activity-model';

const WorkoutActivity: LiveActivityFactory<WorkoutActivityProps> | null = null;
export default WorkoutActivity;
