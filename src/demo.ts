import type { Explainer } from './model.ts';

/**
 * A hand-made sample so the layout can be tried without an API key. It covers
 * 3Blue1Brown's "But what is a neural network?" (Deep learning, chapter 1).
 * Times follow the video's own chapter list. It carries no verbatim quotes.
 */
export const DEMO_VIDEO_ID = 'aircAruvnKk';

export const DEMO_EXPLAINER: Explainer = {
  title: 'But what is a neural network?',
  videoType: 'explainer',
  tldr: 'A neural network that reads handwritten digits is just layers of numbers, where each layer is computed from the last with weights, biases and a squishing function. Learning means finding good values for about 13,000 of those knobs.',
  keyTakeaways: [
    'A neuron is just a thing that holds a number between 0 and 1.',
    'Each layer is computed from the previous one with a weighted sum, a bias and a squishing function.',
    'The hope is that middle layers pick up pieces like edges and loops.',
    'The whole network is one big function with about 13,000 parameters.',
    'Learning means finding the weights and biases that make that function work.',
  ],
  durationSeconds: 1120,
  chapters: [
    { start: 0, end: 67, title: 'Reading a handwritten 3', summary: 'Your brain recognizes sloppy 3s effortlessly even though the pixels differ a lot. Writing a program to do the same is hard.', onScreen: 'Several handwritten 3s at low resolution, then a 28 by 28 pixel grid.', takeaway: 'Recognizing digits is easy for brains and hard to program by hand.' },
    { start: 67, end: 162, title: 'What this series covers', summary: 'The goal is to understand the structure of a plain network that recognizes digits, and in the next video how it learns.', onScreen: 'A preview of the network diagram lighting up as it classifies a digit.', takeaway: 'Structure first, learning next.' },
    { start: 162, end: 215, title: 'Neurons hold numbers', summary: 'A neuron is a thing that holds a number between 0 and 1, called its activation. The first layer has 784 neurons, one per pixel.', onScreen: 'A column of 784 circles, each shaded by its pixel brightness.', takeaway: 'Neuron = a number between 0 and 1.' },
    { start: 215, end: 331, title: 'Layers and the output', summary: 'The network has an input layer, two hidden layers of 16 neurons and an output layer of 10, one per digit. Activations in one layer decide activations in the next.', onScreen: 'The full network diagram with 784, 16, 16 and 10 neurons and lines between layers.', takeaway: 'The brightest output neuron is the network\'s answer.' },
    { start: 331, end: 518, title: 'Why layers might work', summary: 'The hope is that the second layer picks up small edges, the third combines them into loops and lines, and the output combines those into digits.', onScreen: 'A 9 broken into a loop and a line, and the loop broken into small edge pieces.', takeaway: 'Layers might build big patterns out of small ones.' },
    { start: 518, end: 694, title: 'Detecting an edge', summary: 'A neuron can look for an edge by giving positive weights to pixels in a region and negative weights around them. The weighted sum is squished into 0 to 1 with the sigmoid, and a bias sets how high the sum must be before it lights up.', onScreen: 'A grid of weights shown as green and red pixels, the sigmoid curve, and the formula with weights and a bias.', takeaway: 'Weights pick the pattern; the bias sets the threshold.' },
    { start: 694, end: 750, title: 'Counting the knobs', summary: 'Every connection has a weight and every neuron has a bias. Altogether this network has about 13,000 of them.', onScreen: 'A running count of weights and biases ending at 13,002.', takeaway: 'About 13,000 parameters to tune.' },
    { start: 750, end: 806, title: 'What learning means', summary: 'Learning is getting the computer to find a good setting for all those weights and biases instead of setting them by hand.', onScreen: 'Dials for each parameter being turned.', takeaway: 'Learning = finding good weights and biases.' },
    { start: 806, end: 917, title: 'The same thing as matrices', summary: 'A whole layer can be written as a matrix of weights times a vector of activations, plus a bias vector, passed through the sigmoid. This is how code computes it quickly.', onScreen: 'The weight matrix W multiplying the activation vector a, plus b, wrapped in sigma.', takeaway: 'One layer is sigmoid(Wa + b).' },
    { start: 917, end: 987, title: 'Recap: it is a function', summary: 'The network is just a function that takes 784 numbers and gives 10, built from many matrix products and sigmoids.', onScreen: 'The function drawn as a box with 784 inputs and 10 outputs.', takeaway: 'A network is one complicated function.' },
    { start: 987, end: 1023, title: 'Closing thoughts', summary: 'The next video covers how the network learns its weights. The host thanks supporters.', onScreen: 'A preview of the next video and the supporters list.', takeaway: 'Next up: how it learns.' },
    { start: 1023, end: 1120, title: 'Sigmoid versus ReLU', summary: 'A guest explains that modern networks mostly use ReLU instead of the sigmoid, because ReLU is much easier to train.', onScreen: 'Graphs of the sigmoid and ReLU side by side.', takeaway: 'Modern nets mostly use ReLU, not sigmoid.' },
  ],
  concepts: [
    { id: 'neuron', label: 'Neuron', description: 'Something that holds a number between 0 and 1.', importance: 3, firstMention: 162, quote: '' },
    { id: 'activation', label: 'Activation', description: 'The number a neuron holds.', importance: 2, firstMention: 180, quote: '' },
    { id: 'input-layer', label: 'Input layer', description: '784 neurons, one per pixel of the 28 by 28 image.', importance: 2, firstMention: 190, quote: '' },
    { id: 'hidden-layers', label: 'Hidden layers', description: 'Two layers of 16 neurons between input and output.', importance: 3, firstMention: 240, quote: '' },
    { id: 'output-layer', label: 'Output layer', description: '10 neurons, one per digit.', importance: 2, firstMention: 230, quote: '' },
    { id: 'edges-loops', label: 'Edges and loops', description: 'Sub-patterns the hidden layers might detect.', importance: 2, firstMention: 360, quote: '' },
    { id: 'weights', label: 'Weights', description: 'One number per connection that sets how much each input counts.', importance: 3, firstMention: 560, quote: '' },
    { id: 'bias', label: 'Bias', description: 'A number added before squishing that sets how active a neuron tends to be.', importance: 2, firstMention: 640, quote: '' },
    { id: 'sigmoid', label: 'Sigmoid', description: 'Squishes any number into the range 0 to 1.', importance: 2, firstMention: 610, quote: '' },
    { id: 'parameters', label: '~13,000 parameters', description: 'All the weights and biases together.', importance: 2, firstMention: 700, quote: '' },
    { id: 'learning', label: 'Learning', description: 'Finding good values for all the weights and biases.', importance: 3, firstMention: 750, quote: '' },
    { id: 'matrix-form', label: 'Matrix form', description: 'A layer as sigmoid(Wa + b).', importance: 2, firstMention: 810, quote: '' },
    { id: 'network-function', label: 'Network = function', description: 'A function from 784 numbers to 10 numbers.', importance: 3, firstMention: 920, quote: '' },
    { id: 'relu', label: 'ReLU', description: 'A simpler activation, max(0, a), used by most modern networks.', importance: 1, firstMention: 1030, quote: '' },
  ],
  relations: [
    { from: 'activation', to: 'neuron', type: 'part_of', label: 'held by' },
    { from: 'input-layer', to: 'hidden-layers', type: 'leads_to', label: 'feeds' },
    { from: 'hidden-layers', to: 'output-layer', type: 'leads_to', label: 'feeds' },
    { from: 'neuron', to: 'hidden-layers', type: 'part_of', label: 'makes up' },
    { from: 'edges-loops', to: 'hidden-layers', type: 'example_of', label: 'hoped role' },
    { from: 'weights', to: 'activation', type: 'causes', label: 'decide' },
    { from: 'bias', to: 'activation', type: 'causes', label: 'shifts' },
    { from: 'sigmoid', to: 'activation', type: 'causes', label: 'squishes into' },
    { from: 'weights', to: 'parameters', type: 'part_of', label: 'counted in' },
    { from: 'bias', to: 'parameters', type: 'part_of', label: 'counted in' },
    { from: 'learning', to: 'parameters', type: 'requires', label: 'tunes' },
    { from: 'matrix-form', to: 'weights', type: 'related_to', label: 'packs up' },
    { from: 'network-function', to: 'matrix-form', type: 'requires', label: 'built from' },
    { from: 'relu', to: 'sigmoid', type: 'contrasts_with', label: 'replaces' },
  ],
  claims: [
    { text: 'The input image is 28 by 28 pixels, so the first layer has 784 neurons.', time: 190, kind: 'number', quote: '', confidence: 'high' },
    { text: 'This network uses two hidden layers of 16 neurons each.', time: 245, kind: 'number', quote: '', confidence: 'high' },
    { text: 'The choice of two layers of 16 is fairly arbitrary.', time: 250, kind: 'opinion', quote: '', confidence: 'medium' },
    { text: 'Hidden layers might learn edges, then loops and lines.', time: 360, kind: 'prediction', quote: '', confidence: 'medium' },
    { text: 'The sigmoid maps very negative inputs near 0 and very positive inputs near 1.', time: 610, kind: 'fact', quote: '', confidence: 'high' },
    { text: 'The network has about 13,000 weights and biases in total.', time: 700, kind: 'number', quote: '', confidence: 'high' },
    { text: 'Each layer can be computed as sigmoid of a weight matrix times the activations plus a bias vector.', time: 830, kind: 'fact', quote: '', confidence: 'high' },
    { text: 'Modern networks mostly use ReLU because it is easier to train than the sigmoid.', time: 1040, kind: 'fact', quote: '', confidence: 'high' },
  ],
};
