#import <AudioToolbox/AudioToolbox.h>
#import <AVFoundation/AVFoundation.h>

NS_ASSUME_NONNULL_BEGIN
/// Botanical Garden as an Audio Unit. The host's sound flows into the stream.
@interface GardenUnit : AUAudioUnit
/// The plants as they are now: id, type, u, v, semitones and so on.
- (NSArray<NSDictionary<NSString *, id> *> *)plants;
/// What has sounded since the last call, as JSON for the garden on the screen.
- (NSString *)takePicture;
/// Start afresh: the next picture holds all plants and nothing old.
- (void)resetPicture;
/// Something a finger did in the garden: {k: "add", u: 0.2, v: 0.5} and so on.
- (void)send:(NSDictionary<NSString *, id> *)message;
- (void)addPlantAt:(double)u height:(double)v type:(NSInteger)type;
- (void)removePlant:(NSInteger)identifier;
- (void)clearPlants;
/// A new seed, together with the climate that belongs to it.
- (void)plantSeed:(NSInteger)seed;
@end
NS_ASSUME_NONNULL_END
