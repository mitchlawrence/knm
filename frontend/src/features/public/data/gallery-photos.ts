import activitySharing from '../../../assets/activity-sharing.jpg'
import chapelMass from '../../../assets/chapel-mass.jpg'
import danceActivity from '../../../assets/dance-activity.jpg'
import familyVisit from '../../../assets/family-visit-group.jpg'
import heartPoseGroup from '../../../assets/heart-pose-group.jpg'
import karaokeAfternoon from '../../../assets/karaoke-afternoon.jpg'
import visitorsGroupA from '../../../assets/visitors-group-a.jpg'
import visitorsGroupB from '../../../assets/visitors-group-b.jpg'

export const galleryPhotos = [
  {
    src: visitorsGroupA,
    alt: 'Residents spending time with a visiting group',
    caption: 'A warm welcome for visitors',
  },
  {
    src: chapelMass,
    alt: 'Residents and visitors gathered for chapel Mass',
    caption: 'Prayer and community',
  },
  {
    src: karaokeAfternoon,
    alt: 'Residents enjoying a karaoke afternoon',
    caption: 'Music shared together',
  },
  {
    src: activitySharing,
    alt: 'Residents sharing an activity with visitors',
    caption: 'Afternoons of fellowship',
  },
  {
    src: danceActivity,
    alt: 'Residents taking part in a group dance activity',
    caption: 'Movement and joyful moments',
  },
  {
    src: familyVisit,
    alt: 'A family group visiting residents at the Home',
    caption: 'Visits that bring people together',
  },
  {
    src: heartPoseGroup,
    alt: 'Residents and guests making a heart pose together',
    caption: 'Care, connection and belonging',
  },
  {
    src: visitorsGroupB,
    alt: 'Visitors sharing donated supplies with the Home',
    caption: 'Kindness from the community',
  },
] as const
